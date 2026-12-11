import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  PaymentJob,
  type ProcessRefundJobData,
  QueueName,
  refundJobId,
} from '../../infra/queue/queue.constants';

/** Prefix of an UnrecoverableError message from `process-refund` (job.failedReason). */
export const UNRECOVERABLE_PREFIX = 'UNRECOVERABLE: ';

/**
 * process-refund retries for ~17 hours (60s, 120s, ... 8.5h); after that the reconcile sweep
 * retries a failed job again unless its failure was unrecoverable.
 */
export const REFUND_JOB_OPTIONS = {
  attempts: 10,
  backoff: { type: 'exponential', delay: 60_000 },
} as const;

export type RefundRequeueResult = 'ADDED' | 'RETRIED' | 'IN_QUEUE' | 'UNRECOVERABLE';

/** Producer for the `payment` queue. Call after the DB change committed. */
@Injectable()
export class PaymentJobsProducer {
  constructor(@InjectQueue(QueueName.PAYMENT) private readonly queue: Queue) {}

  /**
   * `refund-{paymentId}`: BullMQ ignores the add while that job exists, so an IPN retry and the
   * reconcile sweep cannot start a second refund. Completed jobs are removed (the payment is
   * REFUNDED by then); failed ones are kept for the admin to inspect and retry.
   */
  async enqueueRefund(data: ProcessRefundJobData): Promise<void> {
    await this.queue.add(PaymentJob.PROCESS_REFUND, data, {
      ...REFUND_JOB_OPTIONS,
      jobId: refundJobId(data.paymentId),
      removeOnComplete: true,
    });
  }

  /**
   * Makes sure a REFUND_PENDING payment has a live refund job: adds it when missing (or left
   * completed), retries it with fresh attempts when it failed for a retryable reason. A job that
   * failed as unrecoverable is left for the admin (already logged by the processor).
   */
  async requeueRefund(data: ProcessRefundJobData): Promise<RefundRequeueResult> {
    const job = await this.queue.getJob(refundJobId(data.paymentId));
    if (job) {
      const state = await job.getState();
      if (state === 'failed') {
        if (job.failedReason?.startsWith(UNRECOVERABLE_PREFIX)) return 'UNRECOVERABLE';
        await job.retry('failed', { resetAttemptsMade: true, resetAttemptsStarted: true });
        return 'RETRIED';
      }
      if (state !== 'completed') return 'IN_QUEUE';
      await job.remove();
    }
    await this.enqueueRefund(data);
    return 'ADDED';
  }
}
