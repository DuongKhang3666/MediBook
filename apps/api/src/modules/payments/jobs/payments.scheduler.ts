import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Queue } from 'bullmq';
import { PaymentJob, QueueName } from '../../../infra/queue/queue.constants';

export const RECONCILE_PAYMENTS_SCHEDULER_ID = 'reconcile-payments-every-10m';
export const RECONCILE_PAYMENTS_EVERY_MS = 10 * 60_000;

/** Worker-side bootstrap: upserts the repeatable `reconcile-payments` job (SYSTEM_DESIGN 9.1). */
@Injectable()
export class PaymentsScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PaymentsScheduler.name);

  constructor(@InjectQueue(QueueName.PAYMENT) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        RECONCILE_PAYMENTS_SCHEDULER_ID,
        { every: RECONCILE_PAYMENTS_EVERY_MS },
        // One attempt: the next run 10 minutes later is the retry.
        { name: PaymentJob.RECONCILE_PAYMENTS, data: {}, opts: { attempts: 1 } },
      );
    } catch (err) {
      // Never block worker start-up; the next boot will try again.
      this.logger.error('Failed to schedule reconcile-payments', err as Error);
    }
  }
}
