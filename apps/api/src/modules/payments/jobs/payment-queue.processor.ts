import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import {
  PaymentJob,
  type ProcessRefundJobData,
  QueueName,
} from '../../../infra/queue/queue.constants';
import { PaymentReconcileService } from '../payment-reconcile.service';
import { PaymentRefundsService } from '../payment-refunds.service';

/**
 * The single consumer of the `payment` queue (`reconcile-payments`, `process-refund`), dispatching
 * by job name: a second @Processor('payment') class would compete for jobs it does not know.
 * Handlers re-read state from the DB and are idempotent (SYSTEM_DESIGN 9.2).
 */
// Concurrency 4: a long reconcile run never blocks refunds behind it.
@Processor(QueueName.PAYMENT, { concurrency: 4 })
export class PaymentQueueProcessor extends WorkerHost {
  private readonly logger = new Logger(PaymentQueueProcessor.name);

  constructor(
    private readonly reconcile: PaymentReconcileService,
    private readonly refunds: PaymentRefundsService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case PaymentJob.RECONCILE_PAYMENTS:
        return this.reconcile.run();
      case PaymentJob.PROCESS_REFUND:
        return this.processRefund(job as Job<ProcessRefundJobData>);
      default:
        this.logger.warn(`Unknown job "${job.name}" (${job.id ?? '-'})`);
        return undefined;
    }
  }

  private async processRefund(job: Job<ProcessRefundJobData>): Promise<unknown> {
    const { paymentId, amount, reason } = job.data;
    if (typeof paymentId !== 'string' || !Number.isSafeInteger(amount) || amount <= 0) {
      this.logger.warn(`Job ${job.id ?? '-'} has invalid refund data; skipped`);
      return undefined;
    }
    try {
      return await this.refunds.processRefund(
        // Always queries the gateway before refunding, so a stalled or retried run is safe.
        { paymentId, amount, reason: typeof reason === 'string' ? reason : 'REFUND' },
      );
    } catch (err) {
      const attempts = job.opts.attempts ?? 1;
      const final = err instanceof UnrecoverableError || job.attemptsMade + 1 >= attempts;
      if (final) {
        // Money is owed to a patient and automation gave up: an admin must refund by hand.
        // TODO(phase-5/6): email + admin notification instead of a log line only.
        this.logger.error(
          `[ADMIN ACTION REQUIRED] Refund of payment ${paymentId} (${amount} VND) failed permanently: ${(err as Error).message}`,
        );
      } else {
        this.logger.warn(
          `Refund of payment ${paymentId} failed (attempt ${job.attemptsMade + 1}/${attempts}): ${(err as Error).message}`,
        );
      }
      throw err;
    }
  }
}
