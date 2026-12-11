import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationJob, QueueName } from '../../infra/queue/queue.constants';
import { REDIS } from '../../infra/redis/redis.module';
import {
  DomainEvent,
  type DomainEventJobData,
  domainEventJobId,
  NotificationEventsProducer,
} from './notification-events';

export const REPAIR_EVENTS_SCHEDULER_ID = 'repair-events-every-10m';
export const REPAIR_EVENTS_EVERY_MS = 10 * 60_000;
/** Older facts are not worth a late notice (and the no-show sweep covers the job side). */
const LOOK_BACK = '24 hours';
/** Leaves time for the normal after-commit publish and its first attempt. */
const SETTLE = '2 minutes';
const BATCH = 200;
/** Repairs per event (retry or re-publish) before the job is left for an admin to look at. */
export const MAX_REPAIRS_PER_EVENT = 3;
/** Outlives LOOK_BACK, so an event drops out of the scan before its counter expires. */
const REPAIR_COUNTER_TTL_SECONDS = 48 * 3600;
export const repairCounterKey = (eventJobId: string): string => `repair-events:${eventJobId}`;

/** What repair() did with one lost event. */
export type RepairAction = 'published' | 'retried' | 'republished' | 'pending' | 'gave-up';

/**
 * Safety net for the after-commit publish (SYSTEM_DESIGN 9.2): if Redis failed right after the
 * commit, `appointment-confirmed` / `appointment-cancelled` never reached the queue, so the
 * patient got no notice, email or reminders. The handler's first effect is the patient's
 * notification row (dedupeKey `{fact}:{appointmentId}:{userId}`), so a recent fact without that
 * row was never handled. The event's job (if BullMQ still has it) says why:
 * - none: the publish was lost (or the completed job was trimmed): publish again;
 * - failed: every attempt failed (e.g. Postgres was down): retry it;
 * - completed: the handler ran but left no row: remove the job and publish again;
 * - waiting / delayed / active: still on its way, leave it.
 * Retries and re-publishes are capped per event (MAX_REPAIRS_PER_EVENT, counted in Redis), so a
 * job that keeps failing does not run forever. All of this is safe: the handler is idempotent
 * through dedupeKey.
 */
@Injectable()
export class EventRepairService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EventRepairService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: NotificationEventsProducer,
    @InjectQueue(QueueName.NOTIFICATION) private readonly queue: Queue,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        REPAIR_EVENTS_SCHEDULER_ID,
        { every: REPAIR_EVENTS_EVERY_MS },
        { name: NotificationJob.REPAIR_EVENTS, data: {}, opts: { attempts: 1 } },
      );
    } catch (err) {
      this.logger.error('Failed to schedule repair-events', err as Error);
    }
  }

  /** Returns how many events were re-published. */
  async repair(): Promise<number> {
    const confirmed = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT a.id FROM "Appointment" a
      JOIN "PatientProfile" pp ON pp.id = a."patientId"
      WHERE a.status IN ('CONFIRMED', 'CHECKED_IN')
        AND a."confirmedAt" > now() - ${LOOK_BACK}::interval
        AND a."confirmedAt" < now() - ${SETTLE}::interval
        AND NOT EXISTS (
          SELECT 1 FROM "Notification" n
          WHERE n."dedupeKey" = 'appt-confirmed:' || a.id || ':' || pp."userId"
        )
      ORDER BY a."confirmedAt"
      LIMIT ${BATCH}`);
    const cancelled = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT a.id FROM "Appointment" a
      JOIN "PatientProfile" pp ON pp.id = a."patientId"
      WHERE a.status = 'CANCELLED'
        AND a."confirmedAt" IS NOT NULL
        AND a."cancelledAt" > now() - ${LOOK_BACK}::interval
        AND a."cancelledAt" < now() - ${SETTLE}::interval
        AND NOT EXISTS (
          SELECT 1 FROM "Notification" n
          WHERE n."dedupeKey" = 'appt-cancelled:' || a.id || ':' || pp."userId"
        )
      ORDER BY a."cancelledAt"
      LIMIT ${BATCH}`);

    const events: DomainEventJobData[] = [
      ...confirmed.map(({ id }) => ({
        event: DomainEvent.APPOINTMENT_CONFIRMED,
        appointmentId: id,
      })),
      ...cancelled.map(({ id }) => ({
        event: DomainEvent.APPOINTMENT_CANCELLED,
        appointmentId: id,
      })),
    ];
    let total = 0;
    for (const data of events) {
      try {
        const action = await this.repairOne(data);
        if (action !== 'pending' && action !== 'gave-up') total += 1;
      } catch (err) {
        // One broken job must not stop the rest of the batch.
        this.logger.error(`Could not repair ${domainEventJobId(data)}: ${(err as Error).message}`);
      }
    }
    if (total > 0) this.logger.warn(`Repaired ${total} lost appointment event(s)`);
    return total;
  }

  /** Repairs one lost event according to the state of its job (see the class comment). */
  async repairOne(data: DomainEventJobData): Promise<RepairAction> {
    const id = domainEventJobId(data);
    const job = await this.queue.getJob(id);
    const state = job ? await job.getState() : undefined;
    if (job && state !== 'failed' && state !== 'completed' && state !== 'unknown') {
      return 'pending';
    }

    const key = repairCounterKey(id);
    // One MULTI, so the counter can never be left without a TTL.
    const [[, repairs]] = (await this.redis
      .multi()
      .incr(key)
      .expire(key, REPAIR_COUNTER_TTL_SECONDS, 'NX')
      .exec()) as [[null, number], [null, number]];
    if (repairs > MAX_REPAIRS_PER_EVENT) {
      // Logged once, on the first refused repair; the counter keeps the job quiet afterwards.
      if (repairs === MAX_REPAIRS_PER_EVENT + 1) {
        this.logger.error(
          `Gave up repairing ${id} after ${MAX_REPAIRS_PER_EVENT} attempts (state: ${state ?? 'none'}); see Bull Board`,
        );
      }
      return 'gave-up';
    }

    if (job && state === 'failed') {
      // Fresh attempts: otherwise attemptsMade already equals `attempts` and the next failure
      // fails the job for good without a backoff.
      await job.retry('failed', { resetAttemptsMade: true });
      this.logger.warn(`Retrying failed ${id} (repair ${repairs}/${MAX_REPAIRS_PER_EVENT})`);
      return 'retried';
    }
    if (job) {
      // Completed without the notification row (or a half-removed job): same jobId would be
      // ignored by BullMQ while the old job exists, so remove it first. The handler runs again in
      // full, so the patient may get the confirmation email a second time (capped above).
      await job.remove();
      await this.events.publish(data);
      this.logger.warn(`Re-published ${id} after it ${state} without a notice`);
      return 'republished';
    }
    await this.events.publish(data);
    return 'published';
  }
}
