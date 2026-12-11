/*
 * Stripe test-mode adapter: PaymentIntent + Payment Element (SYSTEM_DESIGN 8.4).
 *
 * Docs used:
 * - Create PaymentIntent: https://docs.stripe.com/api/payment_intents/create
 *   (`automatic_payment_methods.allow_redirects: 'never'` keeps the customer on our page: only
 *   payment methods that complete without a redirect are offered, so the FE can call
 *   `confirmPayment({ redirect: 'if_required' })` and route to /booking/result itself).
 * - Idempotent requests: https://docs.stripe.com/api/idempotent_requests
 * - Webhook signatures: https://docs.stripe.com/webhooks#verify-official-libraries
 * - Retrieve / cancel / refunds: https://docs.stripe.com/api/payment_intents/retrieve,
 *   https://docs.stripe.com/api/payment_intents/cancel, https://docs.stripe.com/api/refunds/create
 * Checkout Sessions are not used: their `expires_at` is at least 30 minutes, longer than a hold.
 * Never logs the secret key, the webhook secret or the Stripe-Signature header.
 */
import { Inject, Injectable } from '@nestjs/common';
import { type Payment, PaymentProvider } from '@prisma/client';
import type Stripe from 'stripe';
import {
  type CallbackVerification,
  type CreatePaymentInput,
  type CreatePaymentResult,
  PaymentProviderError,
  type PaymentProviderAdapter,
  type ProviderTxnStatus,
  type RawCallback,
  type RefundResult,
} from '../../payment-provider.adapter';
import { mapIntentStatus, mapStripeEvent, STRIPE_CURRENCY } from './stripe-mapping';
import { STRIPE_CLIENT, STRIPE_CONFIG, type StripeConfig } from './stripe.config';

/** Stripe error types where retrying the same (idempotent) request can succeed. */
const RETRYABLE_ERRORS: ReadonlySet<string> = new Set([
  'StripeConnectionError',
  'StripeAPIError',
  'StripeRateLimitError',
]);

interface StripeErrorLike {
  type?: string;
  code?: string;
  statusCode?: number;
  message?: string;
}

@Injectable()
export class StripeAdapter implements PaymentProviderAdapter {
  readonly provider = PaymentProvider.STRIPE;

  constructor(
    @Inject(STRIPE_CONFIG) private readonly config: StripeConfig | null,
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
  ) {}

  isConfigured(): boolean {
    return this.config !== null && this.stripe !== null;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const { payment } = input;
    const intent = await this.call('create', () =>
      this.client().paymentIntents.create(
        {
          amount: payment.amount,
          currency: STRIPE_CURRENCY,
          automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
          description: `MediBook ${input.appointment.code}`,
          metadata: {
            paymentId: payment.id,
            txnRef: payment.txnRef,
            appointmentId: input.appointment.id,
          },
        },
        // One intent per Payment row, even if this call is retried.
        { idempotencyKey: payment.txnRef },
      ),
    );
    if (
      !intent.client_secret ||
      intent.amount !== payment.amount ||
      intent.currency !== STRIPE_CURRENCY
    ) {
      throw new PaymentProviderError(`Stripe create ${payment.txnRef}: unexpected intent`);
    }
    return { payUrl: null, clientSecret: intent.client_secret, providerTxnId: intent.id };
  }

  /** `raw.body` must be the exact request bytes (Nest `rawBody: true`). */
  verifyCallback(raw: RawCallback): CallbackVerification {
    const cfg = this.cfg();
    const header = raw.headers?.['stripe-signature'];
    const signature = Array.isArray(header) ? undefined : header;
    if (!Buffer.isBuffer(raw.body) || !signature) {
      return { valid: false, reason: 'MISSING_RAW_BODY_OR_SIGNATURE', payload: {} };
    }
    let event: Stripe.Event;
    try {
      // Checks the HMAC-SHA256 signature (constant time) and the 5-minute timestamp tolerance.
      event = this.client().webhooks.constructEvent(raw.body, signature, cfg.webhookSecret);
    } catch {
      return { valid: false, reason: 'BAD_SIGNATURE', payload: {} };
    }
    return { valid: true, callback: mapStripeEvent(event) };
  }

  async queryTransaction(payment: Payment): Promise<ProviderTxnStatus> {
    const id = payment.providerTxnId;
    const notFound: ProviderTxnStatus = {
      state: 'NOT_FOUND',
      amount: null,
      providerTxnId: null,
      paidAt: null,
      resultCode: 'resource_missing',
    };
    if (!id) return notFound;
    let pi: Stripe.PaymentIntent;
    try {
      pi = await this.call('retrieve', () =>
        this.client().paymentIntents.retrieve(id, { expand: ['latest_charge'] }),
      );
    } catch (err) {
      if (err instanceof PaymentProviderError && err.message.includes('resource_missing')) {
        return notFound;
      }
      throw err;
    }
    if (pi.metadata?.paymentId && pi.metadata.paymentId !== payment.id) {
      throw new PaymentProviderError(`Stripe intent ${pi.id} belongs to another payment`, false);
    }
    if (pi.status !== 'succeeded') return mapIntentStatus(pi);
    // Pending refunds may or may not be in charge.amount_refunded: read the refunds themselves.
    const refunds = await this.call('list refunds', () =>
      this.client().refunds.list({ payment_intent: pi.id, limit: 100 }),
    );
    return mapIntentStatus(pi, refunds.data);
  }

  async refund(payment: Payment, amount: number, reason: string): Promise<RefundResult> {
    const id = payment.providerTxnId;
    if (!id) throw new PaymentProviderError(`Stripe refund ${payment.id}: no PaymentIntent`, false);
    const refund = await this.call('refund', () =>
      this.client().refunds.create(
        {
          payment_intent: id,
          amount,
          reason: 'requested_by_customer',
          metadata: { paymentId: payment.id, reason: reason.slice(0, 200) },
        },
        // Same key on every retry: Stripe returns the first refund instead of refunding twice.
        { idempotencyKey: `refund-${payment.id}` },
      ),
    );
    // pending / requires_action: accepted, completes asynchronously (charge.refunded follows, or
    // refund.failed). The payment stays REFUND_PENDING until then.
    const pending = refund.status === 'pending' || refund.status === 'requires_action';
    return {
      ok: refund.status === 'succeeded' || pending,
      pending,
      retryable: false,
      providerRefundId: refund.id,
      resultCode: refund.status ?? 'unknown',
    };
  }

  /** Voids an abandoned intent. Stripe itself refuses to cancel a succeeded/processing one. */
  async cancel(payment: Payment): Promise<void> {
    const id = payment.providerTxnId;
    if (!id) return;
    await this.call('cancel', () =>
      this.client().paymentIntents.cancel(id, { cancellation_reason: 'abandoned' }),
    );
  }

  private cfg(): StripeConfig {
    if (!this.config) throw new PaymentProviderError('Stripe is not configured', false);
    return this.config;
  }

  private client(): Stripe {
    if (!this.stripe) throw new PaymentProviderError('Stripe is not configured', false);
    return this.stripe;
  }

  /** Stripe SDK errors -> PaymentProviderError (retryable only for transient failures). */
  private async call<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      const e = err as StripeErrorLike;
      const retryable =
        RETRYABLE_ERRORS.has(e.type ?? '') || (e.statusCode !== undefined && e.statusCode >= 500);
      throw new PaymentProviderError(
        `Stripe ${what} failed: ${e.type ?? 'Error'}${e.code ? ` (${e.code})` : ''}`,
        retryable,
      );
    }
  }
}
