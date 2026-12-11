import { type Payment, type PaymentProvider } from '@prisma/client';

/**
 * One gateway (SYSTEM_DESIGN 8.1, Strategy pattern). Adapters only talk to their gateway: they
 * build requests, verify signatures and translate codes. They never read or write Appointment,
 * and never change Payment rows; PaymentSettlementService owns every state transition.
 */
export interface PaymentProviderAdapter {
  readonly provider: PaymentProvider;

  /** Starts a payment at the gateway for a Payment row that is already committed as PENDING. */
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;

  /**
   * Verifies an IPN / webhook / return-URL callback. The signature is checked before anything
   * else is read; an invalid callback yields a redacted payload for the audit row only.
   */
  verifyCallback(raw: RawCallback): CallbackVerification;

  /** Status of the payment at the gateway (reconciliation, refund retries). */
  queryTransaction(payment: Payment): Promise<ProviderTxnStatus>;

  /** Refunds `amount` VND of a paid payment. */
  refund(payment: Payment, amount: number, reason: string): Promise<RefundResult>;

  /**
   * Optional: voids the gateway-side transaction of an abandoned payment so it can no longer be
   * paid (Stripe PaymentIntents do not expire on their own). Only called when
   * `queryTransaction` reported `cancellable: true`; must never cancel a paid transaction.
   */
  cancel?(payment: Payment): Promise<void>;
}

export interface CreatePaymentInput {
  /** `createdAt` is the gateway's create date (VNPay querydr/refund need it again later). */
  payment: Payment;
  appointment: { id: string; code: string };
  /** Customer IP (VNPay vnp_IpAddr). */
  clientIp: string;
  /** Equals the appointment's holdExpiresAt: the gateway must stop accepting payment then. */
  expiresAt: Date;
}

export interface CreatePaymentResult {
  payUrl: string | null;
  clientSecret: string | null;
  providerTxnId: string | null;
}

/** What a controller hands to `verifyCallback`; each adapter reads the parts it signs. */
export interface RawCallback {
  /** Raw query string without the leading "?" (VNPay). */
  query?: string;
  /** Raw body bytes (Stripe) or parsed JSON (MoMo). */
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  /** Caller IP (`req.ip`, TRUST_PROXY-aware): rate limit and audit of rejected deliveries. */
  clientIp?: string;
}

/**
 * - PENDING: the gateway reports an in-progress state (no Payment change; reconcile follows up).
 * - REFUNDED: the gateway reports a refund; `amount` is the total refunded so far (VND).
 * - REFUND_FAILED: the gateway reports that a refund failed (admin action; payment unchanged).
 * - IGNORED: a verified event this integration does not act on (acknowledged, not recorded).
 */
export type CallbackOutcome =
  'SUCCEEDED' | 'FAILED' | 'PENDING' | 'REFUNDED' | 'REFUND_FAILED' | 'IGNORED';

export interface VerifiedCallback {
  /** Idempotency key for `WebhookEvent @@unique([provider, eventKey])`. */
  eventKey: string;
  /**
   * How to find the Payment, in this order: `paymentId` (cross-checked against txnRef and
   * providerTxnId when present), else `txnRef`, else `providerTxnId`.
   */
  paymentId?: string | null;
  txnRef: string | null;
  /** VND as an integer; null when the gateway's amount is malformed (treated as a mismatch). */
  amount: number | null;
  outcome: CallbackOutcome;
  providerTxnId: string | null;
  paidAt: Date | null;
  /** Gateway result code, kept in Payment.failureReason when the payment failed. */
  resultCode: string;
  /** Callback fields with signatures removed: safe to store and log. */
  payload: Record<string, string>;
}

export type CallbackVerification =
  | { valid: true; callback: VerifiedCallback }
  | { valid: false; reason: string; payload: Record<string, string> };

/**
 * - SUCCEEDED: paid (amount and providerTxnId set).
 * - FAILED: the gateway closed the transaction without payment.
 * - PENDING: not completed yet; NOT_FOUND: the gateway has no such transaction.
 * - REFUNDED: fully refunded at the gateway.
 * - REFUND_PENDING: a refund was accepted but has not completed yet (Stripe `pending`).
 * - UNKNOWN: the query itself failed; change nothing.
 */
export type ProviderTxnState =
  'SUCCEEDED' | 'FAILED' | 'PENDING' | 'NOT_FOUND' | 'REFUNDED' | 'REFUND_PENDING' | 'UNKNOWN';

export interface ProviderTxnStatus {
  state: ProviderTxnState;
  amount: number | null;
  providerTxnId: string | null;
  paidAt: Date | null;
  resultCode: string;
  /** The gateway transaction can still be voided (see `PaymentProviderAdapter.cancel`). */
  cancellable?: boolean;
}

export interface RefundResult {
  ok: boolean;
  /** When !ok: whether retrying can help (network error, gateway busy). */
  retryable: boolean;
  providerRefundId: string | null;
  resultCode: string;
  /** ok, but completes asynchronously: the payment stays REFUND_PENDING until confirmed. */
  pending?: boolean;
}

/** Provider-neutral result of handling a callback; each controller maps it to its gateway's reply. */
export type IpnAck =
  | 'OK'
  | 'NOT_FOUND'
  | 'ALREADY_PROCESSED'
  | 'INVALID_AMOUNT'
  | 'INVALID_SIGNATURE'
  | 'RATE_LIMITED'
  | 'ERROR';

/** Thrown by adapters when the gateway cannot be reached or answers unusably. */
export class PaymentProviderError extends Error {
  constructor(
    message: string,
    readonly retryable = true,
  ) {
    super(message);
    this.name = 'PaymentProviderError';
  }
}
