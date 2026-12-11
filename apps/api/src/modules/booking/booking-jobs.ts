import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  BookingJob,
  type ExpireHoldJobData,
  expireHoldJobId,
  type MarkNoShowJobData,
  noShowJobId,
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

  /**
   * Idempotent (jobId derived from the appointment id): calling it twice keeps one job. The
   * processor re-checks status and time, so a job that outlives a cancellation does nothing.
   */
  async scheduleMarkNoShow(appointmentId: string, delayMs: number): Promise<void> {
    const data: MarkNoShowJobData = { appointmentId };
    await this.queue.add(BookingJob.MARK_NO_SHOW, data, {
      jobId: noShowJobId(appointmentId),
      delay: Math.max(0, delayMs),
    });
  }

  /**
   * For cancellation / rescheduling of a CONFIRMED appointment (Phase 6). Best effort, never
   * throws: a job that is already running re-reads the appointment and skips non-CONFIRMED ones.
   */
  async cancelMarkNoShow(appointmentId: string): Promise<void> {
    try {
      await this.queue.remove(noShowJobId(appointmentId));
    } catch (err) {
      this.logger.warn(
        `Could not remove no-show job of ${appointmentId}: ${(err as Error).message}`,
      );
    }
  }
}
