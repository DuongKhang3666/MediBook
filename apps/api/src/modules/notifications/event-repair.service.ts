import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationJob, QueueName } from '../../infra/queue/queue.constants';
import { DomainEvent, NotificationEventsProducer } from './notification-events';

export const REPAIR_EVENTS_SCHEDULER_ID = 'repair-events-every-10m';
export const REPAIR_EVENTS_EVERY_MS = 10 * 60_000;
/** Older facts are not worth a late notice (and the no-show sweep covers the job side). */
const LOOK_BACK = '24 hours';
/** Leaves time for the normal after-commit publish and its first attempt. */
const SETTLE = '2 minutes';
const BATCH = 200;

/**
 * Safety net for the after-commit publish (SYSTEM_DESIGN 9.2): if Redis failed right after the
 * commit, `appointment-confirmed` / `appointment-cancelled` never reached the queue, so the
 * patient got no notice, email or reminders. The handler's first effect is the patient's
 * notification row (dedupeKey `{fact}:{appointmentId}:{userId}`), so a recent fact without that
 * row was never handled. Re-publishing is safe: same jobId while the job still exists, and the
 * handler is idempotent through dedupeKey.
 */
@Injectable()
export class EventRepairService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EventRepairService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: NotificationEventsProducer,
    @InjectQueue(QueueName.NOTIFICATION) private readonly queue: Queue,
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

    for (const { id } of confirmed) {
      await this.events.publish({ event: DomainEvent.APPOINTMENT_CONFIRMED, appointmentId: id });
    }
    for (const { id } of cancelled) {
      await this.events.publish({ event: DomainEvent.APPOINTMENT_CANCELLED, appointmentId: id });
    }
    const total = confirmed.length + cancelled.length;
    if (total > 0) this.logger.warn(`Re-published ${total} lost appointment event(s)`);
    return total;
  }
}
