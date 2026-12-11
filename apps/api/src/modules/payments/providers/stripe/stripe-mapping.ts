/*
 * Stripe objects -> provider-neutral results (pure functions).
 *
 * Docs used:
 * - PaymentIntent statuses / lifecycle: https://docs.stripe.com/payments/paymentintents/lifecycle
 * - Cancel (allowed states): https://docs.stripe.com/api/payment_intents/cancel
 * - Webhook events: https://docs.stripe.com/api/events/types (payment_intent.succeeded,
 *   payment_intent.payment_failed, charge.refunded, refund.failed, charge.refund.updated)
 * - Refund statuses (pending / requires_action / succeeded / failed / canceled):
 *   https://docs.stripe.com/api/refunds/object#refund_object-status
 * - Zero-decimal currencies (VND): https://docs.stripe.com/currencies#zero-decimal
 */
import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@medibook/shared';
import type Stripe from 'stripe';
import {
  type IpnAck,
  type ProviderTxnStatus,
  type VerifiedCallback,
} from '../../payment-provider.adapter';

/** VND is zero-decimal at Stripe: `amount` is the VND integer, no x100. */
export const STRIPE_CURRENCY = 'vnd';

/** States in which Stripe allows `paymentIntents.cancel` and the customer could still pay. */
const CANCELLABLE: ReadonlySet<string> = new Set([
  'requires_payment_method',
  'requires_confirmation',
  'requires_action',
  'requires_capture',
]);

const vnd = (currency: string, amount: number): number | null =>
  currency === STRIPE_CURRENCY && Number.isSafeInteger(amount) ? amount : null;

function ignored(event: Stripe.Event): VerifiedCallback {
  return {
    eventKey: event.id,
    paymentId: null,
    txnRef: null,
    amount: null,
    outcome: 'IGNORED',
    providerTxnId: null,
    paidAt: null,
    resultCode: event.type,
    payload: { id: event.id, type: event.type },
  };
}

/**
 * Verified event -> callback. eventKey is `event.id` (Stripe re-delivers the same id). Only our
 * PaymentIntents (metadata.paymentId set by StripeAdapter) are acted on; other events are IGNORED.
 * The stored payload keeps ids, status and amounts only, never payment-method details.
 */
export function mapStripeEvent(event: Stripe.Event): VerifiedCallback {
  switch (event.type) {
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed': {
      const pi = event.data.object;
      const paymentId = pi.metadata?.paymentId;
      if (!paymentId) return ignored(event);
      const succeeded = event.type === 'payment_intent.succeeded';
      const error = pi.last_payment_error;
      return {
        eventKey: event.id,
        paymentId,
        txnRef: pi.metadata?.txnRef || null,
        // Success: what was actually received; failure: what was asked (must match too).
        amount: vnd(pi.currency, succeeded ? pi.amount_received : pi.amount),
        outcome: succeeded ? 'SUCCEEDED' : 'FAILED',
        providerTxnId: pi.id,
        paidAt: succeeded ? new Date(event.created * 1000) : null,
        resultCode: succeeded
          ? pi.status
          : (error?.decline_code ?? error?.code ?? 'payment_failed'),
        payload: {
          id: event.id,
          type: event.type,
          paymentIntent: pi.id,
          status: pi.status,
          amount: String(pi.amount),
          amountReceived: String(pi.amount_received),
          currency: pi.currency,
          paymentId,
        },
      };
    }
    case 'charge.refunded': {
      const charge = event.data.object;
      const piId =
        typeof charge.payment_intent === 'string'
          ? charge.payment_intent
          : charge.payment_intent?.id;
      if (!piId) return ignored(event);
      return {
        eventKey: event.id,
        // Charges do not carry the PaymentIntent's metadata: found by the intent id.
        paymentId: null,
        txnRef: null,
        amount: vnd(charge.currency, charge.amount_refunded),
        outcome: 'REFUNDED',
        providerTxnId: piId,
        paidAt: null,
        resultCode: 'refunded',
        payload: {
          id: event.id,
          type: event.type,
          charge: charge.id,
          paymentIntent: piId,
          amountRefunded: String(charge.amount_refunded),
          currency: charge.currency,
        },
      };
    }
    case 'refund.failed':
    case 'charge.refund.updated': {
      const refund = event.data.object;
      const piId =
        typeof refund.payment_intent === 'string'
          ? refund.payment_intent
          : refund.payment_intent?.id;
      if (!piId || (refund.status !== 'failed' && refund.status !== 'canceled')) {
        return ignored(event);
      }
      return {
        eventKey: event.id,
        paymentId: null,
        txnRef: null,
        amount: vnd(refund.currency, refund.amount),
        outcome: 'REFUND_FAILED',
        providerTxnId: piId,
        paidAt: null,
        resultCode: refund.failure_reason ?? refund.status,
        payload: {
          id: event.id,
          type: event.type,
          refund: refund.id,
          paymentIntent: piId,
          status: refund.status,
          amount: String(refund.amount),
          currency: refund.currency,
        },
      };
    }
    default:
      return ignored(event);
  }
}

/**
 * Retrieved PaymentIntent (with `latest_charge` expanded) and, for a succeeded one, its refunds
 * -> state for reconcile / refunds. Only `succeeded` refunds count as refunded; a `pending` or
 * `requires_action` one is REFUND_PENDING (the payment must stay REFUND_PENDING meanwhile).
 */
export function mapIntentStatus(
  pi: Stripe.PaymentIntent,
  refunds: readonly Stripe.Refund[] = [],
): ProviderTxnStatus {
  const base = { providerTxnId: pi.id, paidAt: null, resultCode: pi.status };
  switch (pi.status) {
    case 'succeeded': {
      const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
      const refunded = refunds
        .filter((r) => r.status === 'succeeded')
        .reduce((sum, r) => sum + r.amount, 0);
      const amount = vnd(pi.currency, pi.amount_received);
      if (refunded > 0 && refunded >= pi.amount_received) {
        return { ...base, state: 'REFUNDED', amount, resultCode: 'refunded' };
      }
      if (refunds.some((r) => r.status === 'pending' || r.status === 'requires_action')) {
        return { ...base, state: 'REFUND_PENDING', amount, resultCode: 'refund_pending' };
      }
      return {
        ...base,
        state: 'SUCCEEDED',
        amount: vnd(pi.currency, pi.amount_received),
        paidAt: charge ? new Date(charge.created * 1000) : null,
      };
    }
    case 'processing':
      return { ...base, state: 'PENDING', amount: null, cancellable: false };
    case 'canceled':
      return { ...base, state: 'FAILED', amount: null };
    default:
      return {
        ...base,
        state: CANCELLABLE.has(pi.status) ? 'PENDING' : 'UNKNOWN',
        amount: null,
        cancellable: CANCELLABLE.has(pi.status),
      };
  }
}

/**
 * Webhook reply. Stripe retries any non-2xx for up to 3 days
 * (https://docs.stripe.com/webhooks#retries), so:
 * - 200: handled, duplicate (same event.id), ignored type, or not one of our payments (e.g. an
 *   event for another environment sharing the test account: retrying cannot help);
 * - 429: per-IP rate limit on the callback route (Stripe retries later);
 * - 400: bad signature (not from Stripe / wrong secret) or amount mismatch (visible in the
 *   Stripe dashboard as failed deliveries);
 * - 500: unexpected error, so Stripe re-delivers.
 */
export function stripeWebhookReply(ack: IpnAck): { status: number; code?: ErrorCode } {
  switch (ack) {
    case 'OK':
    case 'ALREADY_PROCESSED':
    case 'NOT_FOUND':
      return { status: HttpStatus.OK };
    case 'INVALID_SIGNATURE':
      return { status: HttpStatus.BAD_REQUEST, code: ErrorCode.INVALID_SIGNATURE };
    case 'INVALID_AMOUNT':
      return { status: HttpStatus.BAD_REQUEST, code: ErrorCode.PAYMENT_AMOUNT_MISMATCH };
    case 'RATE_LIMITED':
      return { status: HttpStatus.TOO_MANY_REQUESTS, code: ErrorCode.TOO_MANY_REQUESTS };
    case 'ERROR':
      return { status: HttpStatus.INTERNAL_SERVER_ERROR, code: ErrorCode.INTERNAL_ERROR };
  }
}
