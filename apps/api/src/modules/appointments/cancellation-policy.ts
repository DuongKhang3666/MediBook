import { AppointmentStatus } from '@prisma/client';
import { NO_SHOW_GRACE_MS } from '../../infra/queue/queue.constants';

/**
 * Cancellation policy (SYSTEM_DESIGN 2.4), pure so the preview shown to the patient
 * (`Appointment.cancellation`) and the cancellation itself use the same arithmetic.
 */

const HOUR_MS = 3_600_000;

/** Who cancels a CONFIRMED appointment. Stored on refunded payments as `failureReason`. */
export const CancelActor = {
  PATIENT: 'PATIENT',
  ADMIN: 'ADMIN',
  DOCTOR_DAY_OFF: 'DOCTOR_DAY_OFF',
} as const;
export type CancelActor = (typeof CancelActor)[keyof typeof CancelActor];

/** `Payment.failureReason` of a refund caused by a cancellation (not a booking conflict). */
export const CANCEL_REFUND_REASON: Record<CancelActor, string> = {
  PATIENT: 'CANCELLED_BY_PATIENT',
  ADMIN: 'CANCELLED_BY_ADMIN',
  DOCTOR_DAY_OFF: 'CANCELLED_BY_DOCTOR_DAY_OFF',
};

export interface PaidAmount {
  amount: number;
  refundedAmount: number;
}

/** What is still refundable on a SUCCEEDED payment (never negative). */
export function remainingRefundable(p: PaidAmount): number {
  return Math.max(0, p.amount - p.refundedAmount);
}

/**
 * True when cancelling at `now` refunds in full: the visit starts at least `fullRefundHours`
 * from now. Inside that window the patient gets nothing back. Clinic-side cancellations
 * (admin, doctor's day off) always refund in full and do not use this.
 */
export function patientGetsFullRefund(startAt: Date, now: Date, fullRefundHours: number): boolean {
  return startAt.getTime() - now.getTime() >= fullRefundHours * HOUR_MS;
}

/** VND refunded to the patient for these SUCCEEDED payments. */
export function refundAmountFor(
  actor: CancelActor,
  payments: readonly PaidAmount[],
  startAt: Date,
  now: Date,
  fullRefundHours: number,
): number {
  if (actor === CancelActor.PATIENT && !patientGetsFullRefund(startAt, now, fullRefundHours)) {
    return 0;
  }
  return payments.reduce((sum, p) => sum + remainingRefundable(p), 0);
}

/** A patient may cancel their own CONFIRMED appointment until it starts. */
export function patientMayCancel(status: AppointmentStatus, startAt: Date, now: Date): boolean {
  return status === AppointmentStatus.CONFIRMED && startAt.getTime() > now.getTime();
}

/**
 * The `cancellation` hint of the patient's own appointment, or null when it does not apply
 * (another viewer, not CONFIRMED, or already started).
 */
export function cancellationPreview(input: {
  viewerIsPatient: boolean;
  status: AppointmentStatus;
  startAt: Date;
  now: Date;
  fullRefundHours: number;
  succeededPayments: readonly PaidAmount[];
}): { allowed: boolean; refundAmount: number } | null {
  if (!input.viewerIsPatient || !patientMayCancel(input.status, input.startAt, input.now)) {
    return null;
  }
  return {
    allowed: true,
    refundAmount: refundAmountFor(
      CancelActor.PATIENT,
      input.succeededPayments,
      input.startAt,
      input.now,
      input.fullRefundHours,
    ),
  };
}

// ---- Doctor transitions (SYSTEM_DESIGN 6.7) ----

/** Check-in opens this long before the slot starts... */
export const CHECK_IN_OPENS_BEFORE_MS = 60 * 60_000;
/** ...and closes when the automatic no-show becomes due (slot end + NO_SHOW_GRACE_MS). */
export const CHECK_IN_CLOSES_AFTER_MS = NO_SHOW_GRACE_MS;

export function checkInWindow(slot: { startAt: Date; endAt: Date }): { from: Date; to: Date } {
  return {
    from: new Date(slot.startAt.getTime() - CHECK_IN_OPENS_BEFORE_MS),
    to: new Date(slot.endAt.getTime() + CHECK_IN_CLOSES_AFTER_MS),
  };
}

export function isWithinCheckInWindow(slot: { startAt: Date; endAt: Date }, now: Date): boolean {
  const { from, to } = checkInWindow(slot);
  return now >= from && now <= to;
}

/** A doctor may mark a no-show once the visit should have started. */
export function noShowAllowed(slot: { startAt: Date }, now: Date): boolean {
  return now >= slot.startAt;
}
