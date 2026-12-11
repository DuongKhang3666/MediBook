import { Injectable } from '@nestjs/common';
import { type PaymentProvider } from '@prisma/client';
import { type PaymentProviderAdapter } from './payment-provider.adapter';
import { DemoAdapter } from './providers/demo/demo.adapter';
import { MomoAdapter } from './providers/momo/momo.adapter';
import { StripeAdapter } from './providers/stripe/stripe.adapter';
import { VnpayAdapter } from './providers/vnpay/vnpay.adapter';

/**
 * Picks the adapter for a provider (SYSTEM_DESIGN 8.1). A provider is available only when its
 * credentials are configured. A new gateway: inject its adapter here and add it to the list.
 */
@Injectable()
export class PaymentProvidersRegistry {
  private readonly adapters: ReadonlyMap<PaymentProvider, PaymentProviderAdapter>;

  constructor(vnpay: VnpayAdapter, momo: MomoAdapter, stripe: StripeAdapter, demo: DemoAdapter) {
    // DEMO last: real gateways stay first in the picker. Configured only with PAYMENT_DEMO_ENABLED.
    const configured = [vnpay, momo, stripe, demo].filter((a) => a.isConfigured());
    this.adapters = new Map(configured.map((a) => [a.provider, a]));
  }

  /** Configured providers, in display order. */
  available(): PaymentProvider[] {
    return [...this.adapters.keys()];
  }

  get(provider: PaymentProvider): PaymentProviderAdapter | null {
    return this.adapters.get(provider) ?? null;
  }
}
