import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@medibook/shared';
import { AppointmentStatus, PaymentStatus, type Prisma, SlotStatus } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BookingJobs } from '../booking/booking-jobs';
import { lockPaymentsOf } from '../booking/booking-locks';
import { HoldSideEffects } from '../booking/hold-side-effects';
import { DomainEvent, NotificationEventsProducer } from '../notifications/notification-events';
import { PaymentRefundsService } from '../payments/payment-refunds.service';
import { RealtimeEmitter } from '../realtime/realtime-emitter';
import { Clock } from '../slots/clock';
import { addDays, clinicDateOf, exceptionRanges, overlaps } from '../slots/slot-computation';
import { SlotGenerationService } from '../slots/slot-generation.service';
import {
  CANCEL_REFUND_REASON,
  CancelActor,
  patientGetsFullRefund,
  remainingRefundable,
} from './cancellation-policy';

type Tx = Prisma.TransactionClient;

const TX_OPTIONS = { maxWait: 5_000, timeout: 15_000 } as const;

/** Shown to the patient for a day-off cancellation (the doctor's own note stays private). */
export const DAY_OFF_CANCEL_REASON = 'Bác sĩ có lịch nghỉ vào khung giờ này';

export const AUDIT_APPOINTMENT_CANCEL = 'appointment.cancel';

/** failureReason of a SUCCEEDED payment kept because the patient cancelled too late. */
export const LATE_CANCEL_NO_REFUND = 'CANCELLED_LATE_NO_REFUND';

export interface CancelCommand {
  appointmentId: string;
  actor: CancelActor;
  /** User.id of whoever cancels: the patient, the admin, or the doctor (day off). */
  actorUserId: string;
  /** Stored as cancelReason and shown to the patient. */
  reason: string;
  /** Admin cancellations: request IP for the audit log. */
  ip?: string | null;
  /**
   * Patient: the refund shown in the confirmation dialog. If the policy now gives a different
   * amount (the 24h boundary passed while the dialog was open), nothing is cancelled (409).
   */
  expectedRefundAmount?: number;
}

export interface CancelResult {
  appointmentId: string;
  /** VND marked for refund (REFUND_PENDING); 0 for a late patient cancellation. */
  refundAmount: number;
}

interface LockedAppointment {
  status: string;
  slotId: string;
  doctorId: string;
  patientUserId: string;
  startAt: Date;
  endAt: Date;
}

interface PlannedRefund {
  paymentId: string;
  amount: number;
  reason: string;
}

type TxOutcome =
  | {
      kind: 'CANCELLED';
      appt: LockedAppointment;
      refunds: PlannedRefund[];
      /** New status of the slot, or null when it was left alone (already started). */
      slotStatus: SlotStatus | null;
    }
  | { kind: 'NOT_FOUND' }
  | { kind: 'NOT_CANCELLABLE'; message: string }
  | { kind: 'REFUND_CHANGED'; refundAmount: number }
  /** Day-off path only: no exception covers the slot (any more). */
  | { kind: 'SKIPPED'; message: string };

/**
 * Cancellation of a CONFIRMED appointment (SYSTEM_DESIGN 2.4, 6.6, 6.7), shared by the patient,
 * the admin and the doctor's day off.
 *
 * One transaction, global lock order Payment -> Appointment -> (doctor generation lock) -> Slot:
 * lock the appointment's payments, lock the appointment, mark the SUCCEEDED payments
 * REFUND_PENDING, CONFIRMED -> CANCELLED (conditional), free the slot if it is still ahead,
 * write the audit log (admin). The refund request is therefore committed with the cancellation:
 * a crash after commit loses at most the job enqueue, which the reconcile sweep re-adds for any
 * REFUND_PENDING payment without a live job. Everything else (enqueue refund, cancel the
 * no-show job, domain event, socket events) runs after commit and never throws.
 */
@Injectable()
export class AppointmentCancellationService {
  private readonly logger = new Logger(AppointmentCancellationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly config: AppConfigService,
    private readonly generation: SlotGenerationService,
    private readonly refunds: PaymentRefundsService,
    private readonly jobs: BookingJobs,
    private readonly holdEffects: HoldSideEffects,
    private readonly emitter: RealtimeEmitter,
    private readonly notifications: NotificationEventsProducer,
  ) {}

  /**
   * Patient or admin cancellation. 404 for a missing appointment or (patient) someone else's;
   * 409 APPOINTMENT_NOT_CANCELLABLE for anything but CONFIRMED (and, for the patient, once the
   * visit has started).
   */
  async cancel(cmd: CancelCommand): Promise<CancelResult> {
    const outcome = await this.runCancellation(cmd);
    switch (outcome.kind) {
      case 'CANCELLED':
        return {
          appointmentId: cmd.appointmentId,
          refundAmount: outcome.refunds.reduce((n, r) => n + r.amount, 0),
        };
      case 'NOT_FOUND':
        throw new AppException(
          ErrorCode.NOT_FOUND,
          HttpStatus.NOT_FOUND,
          'Không tìm thấy lịch hẹn',
        );
      case 'REFUND_CHANGED':
        throw new AppException(
          ErrorCode.CANCELLATION_REFUND_CHANGED,
          HttpStatus.CONFLICT,
          undefined,
          { refundAmount: outcome.refundAmount },
        );
      case 'NOT_CANCELLABLE':
      case 'SKIPPED':
        throw new AppException(
          ErrorCode.APPOINTMENT_NOT_CANCELLABLE,
          HttpStatus.CONFLICT,
          outcome.message,
        );
    }
  }

  /**
   * Day off over booked visits (SYSTEM_DESIGN 2.4: doctor cancels -> 100% refund + notice).
   * Cancels every future CONFIRMED appointment whose slot overlaps one of the doctor's schedule
   * exceptions (all doctors when `doctorId` is omitted). Run after slot regeneration by the
   * booking-queue processor; idempotent (a cancelled appointment is no longer CONFIRMED), and
   * each appointment re-checks its exception inside its own transaction. Throws after trying
   * all of them if any failed, so the job retries. Returns how many were cancelled.
   */
  async cancelDayOffConflicts(doctorId?: string): Promise<number> {
    const timeZone = this.config.get('CLINIC_TIMEZONE');
    const now = this.clock.now();
    const today = clinicDateOf(now, timeZone);
    const exceptions = await this.prisma.scheduleException.findMany({
      where: {
        ...(doctorId ? { doctorId } : {}),
        // From yesterday: a clinic day never spans more than two UTC dates.
        date: { gte: dbDate(addDays(today, -1)) },
      },
      select: { doctorId: true, date: true, startTime: true, endTime: true },
    });
    if (exceptions.length === 0) return 0;

    const rangesByDoctor = new Map<string, ReturnType<typeof exceptionRanges>>();
    for (const e of exceptions) {
      const ranges = rangesByDoctor.get(e.doctorId) ?? [];
      ranges.push(...exceptionRanges([toExceptionInput(e)], timeZone));
      rangesByDoctor.set(e.doctorId, ranges);
    }
    const booked = await this.prisma.appointment.findMany({
      where: {
        status: AppointmentStatus.CONFIRMED,
        doctorId: { in: [...rangesByDoctor.keys()] },
        slot: { startAt: { gt: now } },
      },
      select: {
        id: true,
        doctorId: true,
        doctor: { select: { userId: true } },
        slot: { select: { startAt: true, endAt: true } },
      },
      orderBy: { id: 'asc' },
    });
    const conflicts = booked.filter((a) =>
      (rangesByDoctor.get(a.doctorId) ?? []).some((r) => overlaps(r, a.slot)),
    );

    let cancelled = 0;
    const failed: string[] = [];
    for (const a of conflicts) {
      try {
        const outcome = await this.runCancellation({
          appointmentId: a.id,
          actor: CancelActor.DOCTOR_DAY_OFF,
          actorUserId: a.doctor.userId,
          reason: DAY_OFF_CANCEL_REASON,
        });
        if (outcome.kind === 'CANCELLED') cancelled++;
        else this.logger.log(`Day-off cancel of ${a.id} skipped: ${outcome.kind}`);
      } catch (err) {
        failed.push(a.id);
        this.logger.error(`Day-off cancel of ${a.id} failed`, err as Error);
      }
    }
    if (cancelled > 0) this.logger.warn(`Cancelled ${cancelled} appointment(s) for days off`);
    if (failed.length > 0) throw new Error(`Day-off cancellation failed for ${failed.join(', ')}`);
    return cancelled;
  }

  private async runCancellation(cmd: CancelCommand): Promise<TxOutcome> {
    const now = this.clock.now();
    const fullRefundHours = this.config.get('CANCEL_FULL_REFUND_HOURS');
    const refundReason = CANCEL_REFUND_REASON[cmd.actor];

    const outcome = await this.prisma.$transaction(async (tx): Promise<TxOutcome> => {
      // 1. Payment rows, 2. Appointment row (global lock order, see booking-locks.ts).
      await lockPaymentsOf(tx, [cmd.appointmentId]);
      const appt = await lockAppointment(tx, cmd.appointmentId);
      if (!appt) return { kind: 'NOT_FOUND' };
      if (cmd.actor === CancelActor.PATIENT && appt.patientUserId !== cmd.actorUserId) {
        return { kind: 'NOT_FOUND' };
      }
      if (appt.status !== AppointmentStatus.CONFIRMED) {
        return { kind: 'NOT_CANCELLABLE', message: notCancellableMessage(appt.status) };
      }
      const started = appt.startAt <= now;
      if (started && cmd.actor !== CancelActor.ADMIN) {
        return { kind: 'NOT_CANCELLABLE', message: 'Lịch khám đã bắt đầu, không thể huỷ' };
      }
      if (cmd.actor === CancelActor.DOCTOR_DAY_OFF && !(await this.coveredByDayOff(tx, appt))) {
        return { kind: 'SKIPPED', message: 'Khung giờ không còn nằm trong ngày nghỉ' };
      }

      // 3. Refund request, committed together with the cancellation.
      const paid = await tx.payment.findMany({
        where: { appointmentId: cmd.appointmentId, status: PaymentStatus.SUCCEEDED },
        select: { id: true, amount: true, refundedAmount: true },
        orderBy: { id: 'asc' },
      });
      const fullRefund =
        cmd.actor !== CancelActor.PATIENT ||
        patientGetsFullRefund(appt.startAt, now, fullRefundHours);
      const refunds: PlannedRefund[] = fullRefund
        ? paid
            .map((p) => ({ paymentId: p.id, amount: remainingRefundable(p), reason: refundReason }))
            .filter((r) => r.amount > 0)
        : [];
      const total = refunds.reduce((n, r) => n + r.amount, 0);
      if (cmd.expectedRefundAmount !== undefined && cmd.expectedRefundAmount !== total) {
        return { kind: 'REFUND_CHANGED', refundAmount: total };
      }
      if (!fullRefund && paid.length > 0) {
        // Kept by policy: marked so the admin "needs attention" list does not flag it.
        await tx.payment.updateMany({
          where: { id: { in: paid.map((p) => p.id) }, status: PaymentStatus.SUCCEEDED },
          data: { failureReason: LATE_CANCEL_NO_REFUND },
        });
      }
      for (const r of refunds) {
        const marked = await this.refunds.markRefundPendingInTx(
          tx,
          r.paymentId,
          r.amount,
          r.reason,
        );
        // Impossible while we hold the row lock; abort rather than cancel without the refund.
        if (!marked) throw new Error(`Payment ${r.paymentId} changed under lock`);
      }

      // 4. The appointment itself (conditional, although the row is locked).
      const { count } = await tx.appointment.updateMany({
        where: { id: cmd.appointmentId, status: AppointmentStatus.CONFIRMED },
        data: {
          status: AppointmentStatus.CANCELLED,
          cancelledAt: now,
          cancelledById: cmd.actorUserId,
          cancelReason: cmd.reason,
        },
      });
      if (count !== 1) throw new Error(`Appointment ${cmd.appointmentId} changed under lock`);

      // 5. The slot, last. A visit that already started keeps its BOOKED slot (history).
      let slotStatus: SlotStatus | null = null;
      if (!started) {
        const target = await this.generation.freedSlotStatus(tx, {
          id: appt.slotId,
          doctorId: appt.doctorId,
          startAt: appt.startAt,
          endAt: appt.endAt,
        });
        const freed = await tx.slot.updateMany({
          where: { id: appt.slotId, status: SlotStatus.BOOKED },
          data: { status: target, version: { increment: 1 } },
        });
        if (freed.count === 1) slotStatus = target;
        else this.logger.warn(`Slot ${appt.slotId} of ${cmd.appointmentId} was not BOOKED`);
      }

      if (cmd.actor === CancelActor.ADMIN) {
        await tx.auditLog.create({
          data: {
            actorId: cmd.actorUserId,
            action: AUDIT_APPOINTMENT_CANCEL,
            entity: 'Appointment',
            entityId: cmd.appointmentId,
            metadata: {
              reason: cmd.reason,
              refundAmount: refunds.reduce((n, r) => n + r.amount, 0),
            },
            ip: cmd.ip ?? null,
          },
        });
      }
      return { kind: 'CANCELLED', appt, refunds, slotStatus };
    }, TX_OPTIONS);

    if (outcome.kind === 'CANCELLED') {
      await this.afterCancelled(
        cmd.appointmentId,
        outcome.appt,
        outcome.refunds,
        outcome.slotStatus,
      );
    }
    return outcome;
  }

  /** Post-commit side effects. Each step is isolated and never throws. */
  private async afterCancelled(
    appointmentId: string,
    appt: LockedAppointment,
    refunds: readonly PlannedRefund[],
    slotStatus: SlotStatus | null,
  ): Promise<void> {
    await this.jobs.cancelMarkNoShow(appointmentId);
    for (const r of refunds) await this.refunds.afterRefundMarked(r);
    // In-app notice + email to the patient (mentions the refund), notice to the doctor unless
    // the doctor caused it, and removal of the reminder jobs. No REFUND_REQUESTED event.
    await this.notifications.publish({ event: DomainEvent.APPOINTMENT_CANCELLED, appointmentId });
    try {
      const slot = { id: appt.slotId, doctorId: appt.doctorId, startAt: appt.startAt };
      if (slotStatus === SlotStatus.AVAILABLE) {
        // slot:released unless a new hold already took it (that hold announced itself).
        await this.holdEffects.afterAbortedHold(slot);
      } else if (slotStatus === SlotStatus.BLOCKED) {
        this.emitter.slotsChanged(appt.doctorId, [this.emitter.clinicDate(appt.startAt)]);
      }
      this.emitter.appointmentUpdated(appt.patientUserId, {
        appointmentId,
        status: AppointmentStatus.CANCELLED,
      });
    } catch (err) {
      this.logger.error(`afterCancelled(${appointmentId}): realtime effects failed`, err as Error);
    }
  }

  /** The slot overlaps one of the doctor's exceptions (same rule as slot generation). */
  private async coveredByDayOff(tx: Tx, appt: LockedAppointment): Promise<boolean> {
    const timeZone = this.config.get('CLINIC_TIMEZONE');
    const dates = new Set([
      clinicDateOf(appt.startAt, timeZone),
      clinicDateOf(new Date(appt.endAt.getTime() - 1), timeZone),
    ]);
    const exceptions = await tx.scheduleException.findMany({
      where: { doctorId: appt.doctorId, date: { in: [...dates].map(dbDate) } },
      select: { date: true, startTime: true, endTime: true },
    });
    return exceptionRanges(exceptions.map(toExceptionInput), timeZone).some((r) =>
      overlaps(r, appt),
    );
  }
}

/** Appointment row lock (after the Payment locks), with what the cancellation needs. */
async function lockAppointment(tx: Tx, appointmentId: string): Promise<LockedAppointment | null> {
  const rows = await tx.$queryRaw<LockedAppointment[]>`
    SELECT a.status::text AS status, a."slotId", a."doctorId", p."userId" AS "patientUserId",
           s."startAt", s."endAt"
    FROM "Appointment" a
    JOIN "PatientProfile" p ON p.id = a."patientId"
    JOIN "Slot" s ON s.id = a."slotId"
    WHERE a.id = ${appointmentId}
    FOR UPDATE OF a`;
  return rows[0] ?? null;
}

function notCancellableMessage(status: string): string {
  switch (status) {
    case AppointmentStatus.PENDING_PAYMENT:
      return 'Lịch hẹn chưa thanh toán: hãy huỷ giữ chỗ';
    case AppointmentStatus.CANCELLED:
      return 'Lịch hẹn đã được huỷ trước đó';
    default:
      return 'Lịch hẹn không còn ở trạng thái có thể huỷ';
  }
}

function toExceptionInput(e: { date: Date; startTime: string | null; endTime: string | null }) {
  return { date: e.date.toISOString().slice(0, 10), startTime: e.startTime, endTime: e.endTime };
}

/** `@db.Date` columns are compared as UTC midnight. */
function dbDate(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}
