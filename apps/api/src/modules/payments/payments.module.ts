import { Module } from '@nestjs/common';
import { RateLimiterService } from '../../common/rate-limit/rate-limiter.service';
import { DemoController } from './demo.controller';
import { DemoSimulationService } from './demo-simulation.service';
import { MomoController } from './momo.controller';
import { StripeController } from './stripe.controller';
import { PaymentWebhooksService } from './payment-webhooks.service';
import { PaymentsController } from './payments.controller';
import { PaymentsCoreModule } from './payments-core.module';
import { PaymentsService } from './payments.service';
import { VnpayController } from './vnpay.controller';

/** `/payments` HTTP API: create, status, providers, gateway callbacks. */
@Module({
  imports: [PaymentsCoreModule],
  controllers: [
    PaymentsController,
    VnpayController,
    MomoController,
    StripeController,
    DemoController,
  ],
  providers: [PaymentsService, PaymentWebhooksService, RateLimiterService, DemoSimulationService],
})
export class PaymentsModule {}
