import { type DefaultJobOptions } from 'bullmq';

/** Queue names (SYSTEM_DESIGN 9.1). */
export const QueueName = {
  NOTIFICATION: 'notification',
} as const;

export const NotificationJob = {
  SEND_EMAIL: 'send-email',
} as const;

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
