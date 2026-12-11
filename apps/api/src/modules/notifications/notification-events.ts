import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { jobId, NotificationJob, QueueName } from '../../infra/queue/queue.constants';

/**
 * Facts other modules report after their transaction committed. The producer only enqueues, so
 * booking and payments never depend on mail, templates or notification storage, and a slow SMTP
 * server never delays an IPN response.
 */
export const DomainEvent = {
  /** Appointment became CONFIRMED (payment succeeded). */
  APPOINTMENT_CONFIRMED: 'appointment-confirmed',
  /** Appointment CANCELLED by patient, doctor, admin or a day off (Phase 6). */
  APPOINTMENT_CANCELLED: 'appointment-cancelled',
  /** A paid amount must be returned (conflict, overlap, too late, duplicate, cancellation). */
  REFUND_REQUESTED: 'refund-requested',
  /** The gateway confirmed the refund. */
  PAYMENT_REFUNDED: 'payment-refunded',
} as const;
export type DomainEvent = (typeof DomainEvent)[keyof typeof DomainEvent];

export type DomainEventJobData =
  | { event: typeof DomainEvent.APPOINTMENT_CONFIRMED; appointmentId: string }
  | { event: typeof DomainEvent.APPOINTMENT_CANCELLED; appointmentId: string }
  | { event: typeof DomainEvent.REFUND_REQUESTED; paymentId: string }
  | { event: typeof DomainEvent.PAYMENT_REFUNDED; paymentId: string };

/** jobId of a domain event: one job per event and entity (`event:{event}:{id}`). */
export function domainEventJobId(data: DomainEventJobData): string {
  const entityId = 'appointmentId' in data ? data.appointmentId : data.paymentId;
  return jobId('event', data.event, entityId);
}

export type ReminderKind = '24h' | '2h';
export const REMINDER_OFFSET_MS: Record<ReminderKind, number> = {
  '24h': 24 * 3600_000,
  '2h': 2 * 3600_000,
};
export interface ReminderJobData {
  appointmentId: string;
  kind: ReminderKind;
}
export const reminderJobId = (kind: ReminderKind, appointmentId: string): string =>
  jobId('reminder', kind, appointmentId);

@Injectable()
export class NotificationEventsProducer {
  private readonly logger = new Logger(NotificationEventsProducer.name);

  constructor(@InjectQueue(QueueName.NOTIFICATION) private readonly queue: Queue) {}

  /**
   * Best effort and idempotent (jobId per event and entity): never throws, because the business
   * change already committed and must not be reported as failed.
   */
  async publish(data: DomainEventJobData): Promise<void> {
    const entityId = 'appointmentId' in data ? data.appointmentId : data.paymentId;
    try {
      await this.queue.add(NotificationJob.DOMAIN_EVENT, data, {
        jobId: domainEventJobId(data),
      });
    } catch (err) {
      this.logger.error(
        `Could not enqueue ${data.event} for ${entityId}: ${(err as Error).message}`,
      );
    }
  }
}
