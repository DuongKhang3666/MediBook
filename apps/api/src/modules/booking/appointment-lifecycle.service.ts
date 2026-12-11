import { Injectable, Logger } from '@nestjs/common';
import { AppointmentStatus, Prisma, SlotStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NO_SHOW_GRACE_MS } from '../../infra/queue/queue.constants';
import { DomainEvent, NotificationEventsProducer } from '../notifications/notification-events';
import { RealtimeEmitter } from '../realtime/realtime-emitter';
import { Clock } from '../slots/clock';
import { BookingJobs } from './booking-jobs';
import { HoldSideEffects, type HoldRef } from './hold-side-effects';
import { expirePendingPayments, lockPaymentsOf } from './booking-locks';
import { isUniqueViolation } from './prisma-errors';

type Tx = Prisma.TransactionClient;

/**
 * - `CONFIRMED`: this call booked the slot.
 * - `ALREADY_CONFIRMED`: the appointment was confirmed before (by an earlier call, possibly for a
 *   different payment); nothing changed.
 * - `CONFLICT`: the slot is gone (booked by someone else, blocked, or the appointment was
 *   cancelled); nothing changed. The caller refunds (SYSTEM_DESIGN 6.5).
 */
export type ConfirmOutcome = 'CONFIRMED' | 'ALREADY_CONFIRMED' | 'CONFLICT';

export type ExpireOutcome = 'EXPIRED' | 'NOOP' | 'NOT_DUE';

/** `NOT_DUE` carries the earliest time the job may act. */
export type NoShowOutcome =
  { outcome: 'NO_SHOW' } | { outcome: 'NOOP' } | { outcome: 'NOT_DUE'; dueAt: Date };

/** Statuses an appointment can only reach after having been confirmed. */
const CONFIRMED_OR_LATER: ReadonlySet<string> = new Set([
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.CHECKED_IN,
  AppointmentStatus.COMPLETED,
  AppointmentStatus.NO_SHOW,
]);
const CONFIRMABLE: ReadonlySet<string> = new Set([
  AppointmentStatus.PENDING_PAYMENT,
  AppointmentStatus.EXPIRED,
]);

/**
 * Appointment transitions driven by payments and jobs (SYSTEM_DESIGN 6.5 - 6.7).
 * Every transition is a conditional update; side effects run after commit.
 *
 * Global row-lock order (all booking transactions, including the payments module's):
 *   Payment -> Appointment -> Slot.
 * The IPN/webhook transaction locks its Payment row FOR UPDATE, then `confirmInTx` locks the
 * Appointment, then updates the Slot. Release, hold replacement, stale-hold cleanup and expiry
 * therefore lock the appointment's payments (`lockPaymentsOf`) before the Appointment update and
 * touch the Slot last; taking them in another order deadlocks (40P01) against a racing IPN.
 */
@Injectable()
export class AppointmentLifecycleService {
  private readonly logger = new Logger(AppointmentLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly effects: HoldSideEffects,
    private readonly emitter: RealtimeEmitter,
    private readonly jobs: BookingJobs,
    private readonly notifications: NotificationEventsProducer,
  ) {}

  /**
   * Confirmation core, called by the payments module inside ITS transaction (which already locked
   * the Payment row and writes the Payment status itself). Layer 3 of double-booking protection:
   * `Slot AVAILABLE -> BOOKED` conditional update. Never leaves the slot BOOKED without a
   * CONFIRMED appointment: both writes sit behind a savepoint, so a lost race (count 0) or a
   * partial-unique violation (EXPIRED -> CONFIRMED while another patient holds the slot) rolls
   * back to it and returns CONFLICT while the caller's transaction stays usable.
   *
   * After the caller commits with `CONFIRMED`, it must call `afterConfirmed(appointmentId)`.
   */
  async confirmInTx(tx: Tx, appointmentId: string): Promise<ConfirmOutcome> {
    // Row lock: concurrent confirmations, releases and expiries of this appointment serialise.
    const rows = await tx.$queryRaw<{ status: string; slotId: string }[]>`
      SELECT status::text AS status, "slotId" FROM "Appointment"
      WHERE id = ${appointmentId} FOR UPDATE`;
    const appt = rows[0];
    if (!appt) throw new Error(`Appointment ${appointmentId} not found`);
    if (CONFIRMED_OR_LATER.has(appt.status)) return 'ALREADY_CONFIRMED';
    if (!CONFIRMABLE.has(appt.status)) return 'CONFLICT';

    const now = this.clock.now();
    await tx.$executeRawUnsafe('SAVEPOINT confirm_appointment');
    try {
      const booked = await tx.slot.updateMany({
        where: { id: appt.slotId, status: SlotStatus.AVAILABLE },
        data: { status: SlotStatus.BOOKED, version: { increment: 1 } },
      });
      if (booked.count !== 1) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT confirm_appointment');
        return 'CONFLICT';
      }
      const confirmed = await tx.appointment.updateMany({
        where: {
          id: appointmentId,
          status: { in: [AppointmentStatus.PENDING_PAYMENT, AppointmentStatus.EXPIRED] },
        },
        data: { status: AppointmentStatus.CONFIRMED, confirmedAt: now, holdExpiresAt: null },
      });
      // Impossible under the row lock; abort the caller's transaction rather than book a slot
      // without a confirmed appointment.
      if (confirmed.count !== 1) throw new Error(`Appointment ${appointmentId} changed under lock`);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT confirm_appointment');
      return 'CONFLICT';
    }
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT confirm_appointment');
    return 'CONFIRMED';
  }

  /**
   * Post-commit side effects of a `CONFIRMED` outcome. Never throws; safe to call twice (every
   * step is idempotent: compare-and-delete keys, jobIds derived from the appointment id, socket
   * events are state notifications). Each step is isolated, so a failing socket emit cannot
   * cost the patient their confirmation email or the no-show job.
   * The domain event fans out (in the worker) to in-app notifications, the confirmation email
   * and the reminder jobs.
   */
  async afterConfirmed(appointmentId: string): Promise<void> {
    let appt;
    try {
      appt = await this.prisma.appointment.findUnique({
        where: { id: appointmentId },
        select: {
          status: true,
          doctorId: true,
          patient: { select: { userId: true } },
          slot: { select: { id: true, doctorId: true, startAt: true, endAt: true } },
        },
      });
    } catch (err) {
      this.logger.error(`afterConfirmed(${appointmentId}): read failed`, err as Error);
      return;
    }
    if (!appt || appt.status !== AppointmentStatus.CONFIRMED) {
      this.logger.warn(`afterConfirmed(${appointmentId}): status is ${appt?.status ?? 'missing'}`);
      return;
    }
    const { slot } = appt;

    try {
      const ref: HoldRef = {
        appointmentId,
        userId: appt.patient.userId,
        slot: { id: slot.id, doctorId: slot.doctorId, startAt: slot.startAt },
      };
      await this.effects.afterBooked(ref);
      this.emitter.appointmentUpdated(ref.userId, {
        appointmentId,
        status: AppointmentStatus.CONFIRMED,
      });
      this.emitter.doctorAppointmentNew(appt.doctorId, {
        appointmentId,
        startAt: slot.startAt.toISOString(),
      });
    } catch (err) {
      this.logger.error(`afterConfirmed(${appointmentId}): realtime effects failed`, err as Error);
    }

    // Best effort and idempotent by itself (never throws).
    await this.notifications.publish({ event: DomainEvent.APPOINTMENT_CONFIRMED, appointmentId });

    try {
      const dueAt = slot.endAt.getTime() + NO_SHOW_GRACE_MS;
      await this.jobs.scheduleMarkNoShow(appointmentId, dueAt - this.clock.now().getTime());
    } catch (err) {
      // The appointment simply stays CONFIRMED after its slot (no money or slot at stake).
      this.logger.error(
        `afterConfirmed(${appointmentId}): mark-no-show not scheduled`,
        err as Error,
      );
    }
  }

  /**
   * `mark-no-show` job (SYSTEM_DESIGN 6.7, 9.1). Re-reads the appointment: only one still
   * CONFIRMED (never checked in) whose slot ended more than NO_SHOW_GRACE_MS ago becomes
   * NO_SHOW. `NOT_DUE` means the job ran early (clock skew, or the slot moved); the processor
   * re-delays it. The slot stays BOOKED: it is in the past and keeps the visit's history.
   */
  async markNoShow(appointmentId: string): Promise<NoShowOutcome> {
    const appt = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: {
        status: true,
        patient: { select: { userId: true } },
        slot: { select: { endAt: true } },
      },
    });
    if (!appt || appt.status !== AppointmentStatus.CONFIRMED) return { outcome: 'NOOP' };
    const now = this.clock.now();
    const dueAt = new Date(appt.slot.endAt.getTime() + NO_SHOW_GRACE_MS);
    if (dueAt > now) return { outcome: 'NOT_DUE', dueAt };

    // Conditional: a concurrent check-in or cancellation wins; the slot's endAt is re-checked
    // in the same statement.
    const { count } = await this.prisma.appointment.updateMany({
      where: {
        id: appointmentId,
        status: AppointmentStatus.CONFIRMED,
        slot: { endAt: { lte: new Date(now.getTime() - NO_SHOW_GRACE_MS) } },
      },
      data: { status: AppointmentStatus.NO_SHOW },
    });
    if (count !== 1) return { outcome: 'NOOP' };
    this.emitter.appointmentUpdated(appt.patient.userId, {
      appointmentId,
      status: AppointmentStatus.NO_SHOW,
    });
    return { outcome: 'NO_SHOW' };
  }

  /**
   * Safety net for a `mark-no-show` job that was never enqueued (Redis failed after commit).
   * Run by the daily `generate-slots` job; each appointment goes through `markNoShow`, so the
   * same conditional update and emit apply. Returns how many became NO_SHOW.
   */
  async sweepOverdueNoShows(limit = 500): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - NO_SHOW_GRACE_MS);
    const overdue = await this.prisma.appointment.findMany({
      where: { status: AppointmentStatus.CONFIRMED, slot: { endAt: { lte: cutoff } } },
      select: { id: true },
      take: limit,
    });
    let marked = 0;
    for (const { id } of overdue) {
      try {
        if ((await this.markNoShow(id)).outcome === 'NO_SHOW') marked++;
      } catch (err) {
        this.logger.error(`sweepOverdueNoShows: ${id} failed`, err as Error);
      }
    }
    if (marked > 0) this.logger.warn(`sweepOverdueNoShows: marked ${marked} missed no-show(s)`);
    return marked;
  }

  /**
   * `expire-hold` job (SYSTEM_DESIGN 6.6, 9.2). Re-reads the appointment: only a PENDING_PAYMENT
   * hold whose holdExpiresAt has passed becomes EXPIRED. `NOT_DUE` means the job ran early (the
   * processor throws so BullMQ retries).
   */
  async expireHold(appointmentId: string): Promise<ExpireOutcome> {
    const appt = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: {
        status: true,
        holdExpiresAt: true,
        patient: { select: { userId: true } },
        slot: { select: { id: true, doctorId: true, startAt: true } },
      },
    });
    if (!appt || appt.status !== AppointmentStatus.PENDING_PAYMENT) return 'NOOP';
    const now = this.clock.now();
    if (appt.holdExpiresAt && appt.holdExpiresAt > now) return 'NOT_DUE';

    const expired = await this.prisma.$transaction(async (tx) => {
      await lockPaymentsOf(tx, [appointmentId]); // Payment -> Appointment (see class comment)
      const { count } = await tx.appointment.updateMany({
        where: {
          id: appointmentId,
          status: AppointmentStatus.PENDING_PAYMENT,
          OR: [{ holdExpiresAt: null }, { holdExpiresAt: { lte: now } }],
        },
        data: { status: AppointmentStatus.EXPIRED },
      });
      if (count === 1) await expirePendingPayments(tx, [appointmentId]);
      return count === 1;
    });
    if (!expired) return 'NOOP';
    await this.effects.afterReleased(
      { appointmentId, userId: appt.patient.userId, slot: appt.slot },
      AppointmentStatus.EXPIRED,
    );
    return 'EXPIRED';
  }
}
