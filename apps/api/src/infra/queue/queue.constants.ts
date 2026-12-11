import { type DefaultJobOptions } from 'bullmq';

/** Queue names (SYSTEM_DESIGN 9.1). */
export const QueueName = {
  NOTIFICATION: 'notification',
  BOOKING: 'booking',
} as const;

export const NotificationJob = {
  SEND_EMAIL: 'send-email',
} as const;

export const BookingJob = {
  /** Repeatable daily at 00:10 clinic time: extend every doctor's slots to today + OPEN_DAYS. */
  GENERATE_SLOTS: 'generate-slots',
  /** After a doctor's weekly schedule, exceptions or slot length changed. */
  REGENERATE_DOCTOR_SLOTS: 'regenerate-doctor-slots',
  /** Delayed HOLD_TTL + GRACE after a hold: PENDING_PAYMENT -> EXPIRED if still unpaid. */
  EXPIRE_HOLD: 'expire-hold',
} as const;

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
