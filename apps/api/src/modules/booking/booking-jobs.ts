import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  BookingJob,
  type ExpireHoldJobData,
  expireHoldJobId,
  QueueName,
} from '../../infra/queue/queue.constants';

/** Booking-queue jobs tied to an appointment. Used in both the API and the worker. */
@Injectable()
export class BookingJobs {
  private readonly logger = new Logger(BookingJobs.name);

  constructor(@InjectQueue(QueueName.BOOKING) private readonly queue: Queue) {}

  /** Idempotent: the jobId is derived from the appointment id. */
  async scheduleExpireHold(appointmentId: string, delayMs: number): Promise<void> {
    const data: ExpireHoldJobData = { appointmentId };
    await this.queue.add(BookingJob.EXPIRE_HOLD, data, {
      jobId: expireHoldJobId(appointmentId),
      delay: delayMs,
    });
  }

  /**
   * Best effort: a job that is already running cannot be removed, but it re-reads the
   * appointment and does nothing once the hold is no longer PENDING_PAYMENT.
   */
  async cancelExpireHold(appointmentId: string): Promise<void> {
    try {
      await this.queue.remove(expireHoldJobId(appointmentId));
    } catch (err) {
      this.logger.warn(
        `Could not remove expire job of ${appointmentId}: ${(err as Error).message}`,
      );
    }
  }
}
