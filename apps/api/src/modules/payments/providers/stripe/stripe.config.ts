import { type Provider } from '@nestjs/common';
import Stripe from 'stripe';
import { AppConfigService } from '../../../../config/app-config.service';
import { GATEWAY_TIMEOUT_MS } from '../../http-fetch';

export const STRIPE_CONFIG = Symbol('STRIPE_CONFIG');
export const STRIPE_CLIENT = Symbol('STRIPE_CLIENT');

/**
 * Pinned explicitly (the SDK types only accept its own latest version): upgrading the `stripe`
 * package is then a deliberate change of this constant too.
 * Changelog: https://docs.stripe.com/upgrades
 */
export const STRIPE_API_VERSION = '2026-11-18.endive' as const;

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
}

/** `null` unless both STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are set. */
export const stripeConfigProvider: Provider = {
  provide: STRIPE_CONFIG,
  inject: [AppConfigService],
  useFactory: (config: AppConfigService): StripeConfig | null => {
    const secretKey = config.get('STRIPE_SECRET_KEY');
    const webhookSecret = config.get('STRIPE_WEBHOOK_SECRET');
    return secretKey && webhookSecret ? { secretKey, webhookSecret } : null;
  },
};

/** The typed Stripe client (tests replace it with one whose HTTP layer is mocked). */
export const stripeClientProvider: Provider = {
  provide: STRIPE_CLIENT,
  inject: [STRIPE_CONFIG],
  useFactory: (config: StripeConfig | null): Stripe | null =>
    config
      ? new Stripe(config.secretKey, {
          apiVersion: STRIPE_API_VERSION,
          // Retries reuse the idempotency key, so they cannot create a second intent/refund.
          maxNetworkRetries: 2,
          timeout: GATEWAY_TIMEOUT_MS,
        })
      : null,
};
