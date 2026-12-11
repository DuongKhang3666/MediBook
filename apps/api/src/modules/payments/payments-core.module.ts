import { NotificationsModule } from '../notifications/notifications.module';
import { Module } from '@nestjs/common';
import { BookingCoreModule } from '../booking/booking-core.module';
import { SlotsCoreModule } from '../slots/slots-core.module';
import { httpFetchProvider } from './http-fetch';
import { PaymentJobsProducer } from './payment-jobs.producer';
import { PaymentProvidersRegistry } from './payment-providers.registry';
import { PaymentReconcileService } from './payment-reconcile.service';
import { PaymentRefundsService } from './payment-refunds.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { DemoGateway } from './providers/demo/demo-gateway';
import { DEMO_CONFIG, demoConfigProvider } from './providers/demo/demo.config';
import { DemoAdapter } from './providers/demo/demo.adapter';
import { momoConfigProvider } from './providers/momo/momo.config';
import { MomoAdapter } from './providers/momo/momo.adapter';
import { stripeClientProvider, stripeConfigProvider } from './providers/stripe/stripe.config';
import { StripeAdapter } from './providers/stripe/stripe.adapter';
import { vnpayConfigProvider } from './providers/vnpay/vnpay.config';
import { VnpayAdapter } from './providers/vnpay/vnpay.adapter';

/**
 * Payment services shared by the HTTP module and the worker (no controllers, no processors).
 * Needs the global Prisma, Queue, Config and RealtimeEmitter modules.
 * Note: imports BookingCoreModule (confirmInTx), so BookingCoreModule must not import this one;
 * a cancellation flow that calls `PaymentRefundsService.requestRefund` should live in a module
 * importing both (e.g. AppointmentsModule).
 */
@Module({
  // NotificationsModule: refund domain events (it depends on neither payments nor booking).
  imports: [BookingCoreModule, SlotsCoreModule, NotificationsModule],
  providers: [
    httpFetchProvider,
    vnpayConfigProvider,
    VnpayAdapter,
    momoConfigProvider,
    MomoAdapter,
    stripeConfigProvider,
    stripeClientProvider,
    StripeAdapter,
    demoConfigProvider,
    DemoGateway,
    DemoAdapter,
    PaymentProvidersRegistry,
    PaymentJobsProducer,
    PaymentSettlementService,
    PaymentRefundsService,
    PaymentReconcileService,
  ],
  exports: [
    PaymentProvidersRegistry,
    PaymentSettlementService,
    PaymentRefundsService,
    PaymentReconcileService,
    // DEMO simulate endpoint (PaymentsModule).
    DEMO_CONFIG,
    DemoGateway,
    SlotsCoreModule,
    // AdminAlertsService for the webhook service and the refund processor.
    NotificationsModule,
  ],
})
export class PaymentsCoreModule {}
