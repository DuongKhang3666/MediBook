import { Module } from '@nestjs/common';
import { PaymentQueueProcessor } from './jobs/payment-queue.processor';
import { PaymentsScheduler } from './jobs/payments.scheduler';
import { PaymentsCoreModule } from './payments-core.module';

/** Registered in the worker process, or in the API when RUN_WORKER_IN_API=true. */
@Module({
  imports: [PaymentsCoreModule],
  providers: [PaymentQueueProcessor, PaymentsScheduler],
})
export class PaymentsWorkerModule {}
