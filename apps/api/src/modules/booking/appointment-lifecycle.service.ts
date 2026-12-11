import { Injectable, Logger } from '@nestjs/common';
import { AppointmentStatus, Prisma, SlotStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RealtimeEmitter } from '../realtime/realtime-emitter';
import { Clock } from '../slots/clock';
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
   * Post-commit side effects of a `CONFIRMED` outcome. Never throws; safe to call twice.
   * TODO(phase-5): enqueue reminder-24h / reminder-2h / mark-no-show, the confirmation email and
   * `notification:new`.
   */
  async afterConfirmed(appointmentId: string): Promise<void> {
    try {
      const appt = await this.prisma.appointment.findUnique({
        where: { id: appointmentId },
        select: {
          status: true,
          doctorId: true,
          patient: { select: { userId: true } },
          slot: { select: { id: true, doctorId: true, startAt: true } },
        },
      });
      if (!appt || appt.status !== AppointmentStatus.CONFIRMED) {
        this.logger.warn(
          `afterConfirmed(${appointmentId}): status is ${appt?.status ?? 'missing'}`,
        );
        return;
      }
      const ref: HoldRef = { appointmentId, userId: appt.patient.userId, slot: appt.slot };
      await this.effects.afterBooked(ref);
      this.emitter.appointmentUpdated(ref.userId, {
        appointmentId,
        status: AppointmentStatus.CONFIRMED,
      });
      this.emitter.doctorAppointmentNew(appt.doctorId, {
        appointmentId,
        startAt: appt.slot.startAt.toISOString(),
      });
    } catch (err) {
      this.logger.error(`afterConfirmed(${appointmentId}) failed`, err as Error);
    }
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
