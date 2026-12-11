import { type DefaultJobOptions } from 'bullmq';

/** Queue names (SYSTEM_DESIGN 9.1). */
export const QueueName = {
  NOTIFICATION: 'notification',
  BOOKING: 'booking',
  PAYMENT: 'payment',
} as const;

export const PaymentJob = {
  /** Repeatable every 10 minutes: query the gateway for stale payments, sweep lost hold expiries. */
  RECONCILE_PAYMENTS: 'reconcile-payments',
  /** Calls the gateway refund API for a REFUND_PENDING payment. */
  PROCESS_REFUND: 'process-refund',
} as const;

export interface ProcessRefundJobData {
  paymentId: string;
  /** VND to refund. */
  amount: number;
  reason: string;
}

/** `refund-{paymentId}` (SYSTEM_DESIGN 9.1 lists `refund:{paymentId}`; 2-part ids use "-"). */
export function refundJobId(paymentId: string): string {
  return jobId('refund', paymentId);
}

export const NotificationJob = {
  SEND_EMAIL: 'send-email',
  /** A booking/payment fact that users must hear about; fan-out happens in the worker. */
  DOMAIN_EVENT: 'domain-event',
  /** Delayed to startAt - 24h / - 2h (SYSTEM_DESIGN 9.1). */
  REMINDER: 'reminder',
  /** Every 10 minutes: re-publishes confirmed/cancelled events lost between commit and enqueue. */
  REPAIR_EVENTS: 'repair-events',
} as const;

export const BookingJob = {
  /** Repeatable daily at 00:10 clinic time: extend every doctor's slots to today + OPEN_DAYS. */
  GENERATE_SLOTS: 'generate-slots',
  /** After a doctor's weekly schedule, exceptions or slot length changed. */
  REGENERATE_DOCTOR_SLOTS: 'regenerate-doctor-slots',
  /** Delayed HOLD_TTL + GRACE after a hold: PENDING_PAYMENT -> EXPIRED if still unpaid. */
  EXPIRE_HOLD: 'expire-hold',
  /** Delayed to slot.endAt + NO_SHOW_GRACE_MS after confirmation: CONFIRMED -> NO_SHOW. */
  MARK_NO_SHOW: 'mark-no-show',
} as const;

export interface MarkNoShowJobData {
  appointmentId: string;
}

/** An appointment still CONFIRMED this long after its slot ended becomes NO_SHOW (SYSTEM_DESIGN 9.1). */
export const NO_SHOW_GRACE_MS = 30 * 60_000;

/** `noshow-{appointmentId}` (SYSTEM_DESIGN 9.1). */
export function noShowJobId(appointmentId: string): string {
  return jobId('noshow', appointmentId);
}

export interface RegenerateDoctorSlotsJobData {
  doctorId: string;
}

export interface ExpireHoldJobData {
  appointmentId: string;
}

/** `expire-{appointmentId}` (SYSTEM_DESIGN 9.1, 2-part ids are joined with "-"). */
export function expireHoldJobId(appointmentId: string): string {
  return jobId('expire', appointmentId);
}

/** SYSTEM_DESIGN 9.2 defaults. */
export const DEFAULT_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: 1000,
  removeOnFail: false,
};

/**
 * BullMQ 5 rejects custom job ids containing ":" unless they split into exactly 3 parts,
 * and rejects integer-like ids. Build ids through this helper to stay valid.
 */
export function jobId(...parts: [string, string, string] | [string, string]): string {
  return parts.length === 3 ? parts.join(':') : parts.join('-');
}
