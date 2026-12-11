/*
 * DEMO: an offline, simulated gateway for local demos (NEXT_STEPS P0-2). Enabled only by
 * PAYMENT_DEMO_ENABLED=true, which validateEnv refuses in production.
 *
 * No external documentation exists; the protocol is defined in demo-signing.ts (HMAC-SHA256 with
 * PAYMENT_DEMO_SECRET) and demo-gateway.ts (gateway state in Redis `demo:txn:{txnRef}`).
 * Flow: createPayment opens a PENDING transaction and returns a signed link to the FE page
 * /demo-gateway; the user's click (POST /payments/demo/simulate) changes the gateway state and
 * the gateway sends a signed JSON callback through PaymentWebhooksService, like any IPN.
 * Never logs the secret or any signature.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { type DemoPaymentOutcome } from '@medibook/shared';
import { type Payment, PaymentProvider } from '@prisma/client';
import {
  type CallbackOutcome,
  type CallbackVerification,
  type CreatePaymentInput,
  type CreatePaymentResult,
  PaymentProviderError,
  type PaymentProviderAdapter,
  type ProviderTxnState,
  type ProviderTxnStatus,
  type RawCallback,
  type RefundResult,
} from '../../payment-provider.adapter';
import { DemoGateway, type DemoTxnStatus } from './demo-gateway';
import {
  DEMO_OUTCOMES,
  normalizeCallbackBody,
  redactCallback,
  signPayLink,
  verifyCallbackSignature,
} from './demo-signing';
import { DEMO_CONFIG, type DemoConfig } from './demo.config';

const TXN_REF = /^[0-9A-Za-z]{1,64}$/;
const TRANS_ID = /^\d{1,20}$/;

const CALLBACK_OUTCOME: Record<DemoPaymentOutcome, CallbackOutcome> = {
  SUCCESS: 'SUCCEEDED',
  FAILED: 'FAILED',
  CANCELLED: 'FAILED',
};

const QUERY_STATE: Record<DemoTxnStatus, ProviderTxnState> = {
  PENDING: 'PENDING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  CANCELLED: 'FAILED',
  REFUNDED: 'REFUNDED',
};

@Injectable()
export class DemoAdapter implements PaymentProviderAdapter {
  readonly provider = PaymentProvider.DEMO;
  private readonly logger = new Logger(DemoAdapter.name);

  constructor(
    @Inject(DEMO_CONFIG) private readonly config: DemoConfig | null,
    private readonly gateway: DemoGateway,
  ) {}

  isConfigured(): boolean {
    return this.config !== null;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const cfg = this.cfg();
    const { payment } = input;
    // The link dies with the hold, like vnp_ExpireDate.
    await this.gateway.open(payment.txnRef, payment.amount, input.expiresAt);
    const params = new URLSearchParams({
      txnRef: payment.txnRef,
      amount: String(payment.amount),
      expiresAt: input.expiresAt.toISOString(),
      sig: signPayLink(cfg.secret, payment.txnRef, payment.amount, input.expiresAt),
    });
    return {
      payUrl: `${cfg.appUrl}/demo-gateway?${params.toString()}`,
      clientSecret: null,
      providerTxnId: null,
    };
  }

  /** JSON callback (`body`). Signature first: nothing else is read before it verifies. */
  verifyCallback(raw: RawCallback): CallbackVerification {
    const cfg = this.cfg();
    const fields = normalizeCallbackBody(raw.body);
    const payload = redactCallback(fields);
    if (!verifyCallbackSignature(cfg.secret, fields)) {
      return { valid: false, reason: 'BAD_SIGNATURE', payload };
    }
    const outcome = DEMO_OUTCOMES.find((o) => o === fields.outcome);
    if (!outcome) return { valid: false, reason: 'BAD_OUTCOME', payload };
    if (!TXN_REF.test(fields.txnRef)) return { valid: false, reason: 'BAD_TXN_REF', payload };
    if (!TRANS_ID.test(fields.transId)) return { valid: false, reason: 'BAD_TRANS_ID', payload };
    const paidAtMs = /^\d{1,15}$/.test(fields.paidAt) ? Number(fields.paidAt) : null;

    return {
      valid: true,
      callback: {
        // One event per (transaction, outcome): a repeated click is a duplicate delivery.
        eventKey: `${fields.txnRef}:${outcome}`,
        txnRef: fields.txnRef,
        amount: parseVnd(fields.amount),
        outcome: CALLBACK_OUTCOME[outcome],
        providerTxnId: outcome === 'SUCCESS' ? fields.transId : null,
        paidAt: outcome === 'SUCCESS' && paidAtMs ? new Date(paidAtMs) : null,
        resultCode: outcome,
        payload,
      },
    };
  }

  async queryTransaction(payment: Payment): Promise<ProviderTxnStatus> {
    this.cfg();
    const txn = await this.gateway.get(payment.txnRef);
    if (!txn) {
      return {
        state: 'NOT_FOUND',
        amount: null,
        providerTxnId: null,
        paidAt: null,
        resultCode: 'MISSING',
      };
    }
    // Read from Redis: anything unexpected is UNKNOWN (reconcile changes nothing).
    const state =
      (QUERY_STATE as Partial<Record<string, ProviderTxnState>>)[txn.status] ?? 'UNKNOWN';
    if (state === 'UNKNOWN') this.logger.warn(`query ${payment.txnRef}: status=${txn.status}`);
    const paid = txn.status === 'SUCCEEDED' || txn.status === 'REFUNDED';
    return {
      state,
      amount: txn.amount,
      providerTxnId: paid ? txn.transId : null,
      paidAt: paid ? txn.paidAt : null,
      resultCode: txn.status,
    };
  }

  async refund(payment: Payment, amount: number, _reason: string): Promise<RefundResult> {
    this.cfg();
    const res = await this.gateway.refund(payment.txnRef, amount);
    if (res === 'OK' || res === 'ALREADY') {
      return {
        ok: true,
        retryable: false,
        providerRefundId: `${payment.txnRef}-RF`,
        resultCode: res,
      };
    }
    this.logger.warn(`refund ${payment.txnRef}: ${res}`);
    return { ok: false, retryable: false, providerRefundId: null, resultCode: res };
  }

  private cfg(): DemoConfig {
    if (!this.config) throw new PaymentProviderError('DEMO is not enabled', false);
    return this.config;
  }
}

/** VND integer amount; null when malformed. */
function parseVnd(value: string): number | null {
  return /^\d{1,12}$/.test(value) ? Number(value) : null;
}
