import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { type PaymentProvider } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { RateLimiterService } from '../../common/rate-limit/rate-limiter.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AdminAlertKind, AdminAlertsService } from '../notifications/admin-alerts.service';
import { type IpnAck, type RawCallback, type VerifiedCallback } from './payment-provider.adapter';
import { PaymentProvidersRegistry } from './payment-providers.registry';
import { PaymentSettlementService } from './payment-settlement.service';

/** Per caller IP and gateway: generous, so a gateway's own retries always pass (SYSTEM_DESIGN 14). */
const CALLBACK_RATE_LIMIT = 120;
const CALLBACK_RATE_WINDOW_SECONDS = 60;
const AUDIT_VALUE_MAX = 100;

/**
 * What a rejected (invalid-signature) delivery may store: a few known, non-secret fields to
 * correlate it, truncated, plus the caller IP. Anything else an attacker sends is dropped, so
 * forged deliveries cannot grow WebhookEvent with arbitrary payloads.
 */
const INVALID_AUDIT_FIELDS: Record<PaymentProvider, readonly string[]> = {
  VNPAY: ['vnp_TxnRef', 'vnp_Amount', 'vnp_ResponseCode', 'vnp_TransactionStatus', 'vnp_TmnCode'],
  MOMO: ['orderId', 'amount', 'resultCode', 'partnerCode'],
  STRIPE: [],
  DEMO: ['txnRef', 'amount', 'outcome'],
};

export function invalidAuditPayload(
  provider: PaymentProvider,
  payload: Record<string, string>,
  clientIp: string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of INVALID_AUDIT_FIELDS[provider]) {
    const value = payload[key];
    if (typeof value === 'string') out[key] = value.slice(0, AUDIT_VALUE_MAX);
  }
  if (provider === 'STRIPE') out.note = 'signature verification failed; body not stored';
  out.ip = (clientIp ?? 'unknown').slice(0, 64);
  return out;
}

/**
 * Server-to-server callbacks (IPN / webhook), SYSTEM_DESIGN 8.5, in this order:
 * 1. verify the signature (invalid -> WebhookEvent(signatureValid=false), INVALID_SIGNATURE),
 * 2. find the payment by txnRef (NOT_FOUND), 3. compare the amount (INVALID_AMOUNT),
 * 4. idempotency + state change in PaymentSettlementService (ALREADY_PROCESSED / OK).
 * A per-IP rate limit runs before everything (RATE_LIMITED); it reads no payment data.
 * Never throws: unexpected errors become ERROR so the gateway retries.
 * Each controller maps the IpnAck to its gateway's reply format.
 */
@Injectable()
export class PaymentWebhooksService {
  private readonly logger = new Logger(PaymentWebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: PaymentProvidersRegistry,
    private readonly settlement: PaymentSettlementService,
    private readonly rateLimiter: RateLimiterService,
    private readonly alerts: AdminAlertsService,
  ) {}

  /** false when the caller is over the limit. Fails open: Redis trouble never blocks a payment. */
  private async withinRateLimit(provider: PaymentProvider, ip: string | undefined) {
    try {
      await this.rateLimiter.consume(
        `ipn:${provider}:${ip ?? 'unknown'}`,
        CALLBACK_RATE_LIMIT,
        CALLBACK_RATE_WINDOW_SECONDS,
      );
      return true;
    } catch (err) {
      if (err instanceof AppException && err.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
        this.logger.warn(`${provider} callback rate limit hit for ${ip ?? 'unknown'}`);
        return false;
      }
      this.logger.warn(`${provider} callback rate limiter unavailable: ${(err as Error).message}`);
      return true;
    }
  }

  async handleCallback(provider: PaymentProvider, raw: RawCallback): Promise<IpnAck> {
    const adapter = this.registry.get(provider);
    if (!adapter) {
      this.logger.warn(`${provider} callback received but the provider is not configured`);
      return 'ERROR';
    }
    if (!(await this.withinRateLimit(provider, raw.clientIp))) return 'RATE_LIMITED';
    let verification;
    try {
      verification = adapter.verifyCallback(raw);
    } catch (err) {
      this.logger.error(`${provider} callback verification crashed`, err as Error);
      return 'ERROR';
    }
    if (!verification.valid) {
      this.logger.warn(`Rejected ${provider} callback: ${verification.reason}`);
      // Random key: an invalid delivery must never occupy the eventKey of a genuine one.
      await this.record(
        provider,
        `invalid:${randomUUID()}`,
        false,
        invalidAuditPayload(provider, verification.payload, raw.clientIp),
        { error: `INVALID_SIGNATURE:${verification.reason}`.slice(0, 200) },
      );
      return 'INVALID_SIGNATURE';
    }

    const cb = verification.callback;
    const ref = cb.txnRef ?? cb.paymentId ?? cb.providerTxnId ?? '-';
    if (cb.outcome === 'IGNORED') return 'OK';
    try {
      const payment = await this.findPayment(provider, cb);
      if (!payment) {
        this.logger.warn(`${provider} callback for unknown payment ${ref}`);
        await this.record(provider, `${cb.eventKey}#not-found`, true, cb.payload, {
          error: 'PAYMENT_NOT_FOUND',
        });
        return 'NOT_FOUND';
      }
      if (cb.outcome === 'REFUND_FAILED') {
        // Recorded once per event id; the payment stays REFUND_PENDING for an admin.
        const fresh = await this.record(provider, cb.eventKey, true, cb.payload, {
          error: 'REFUND_FAILED',
        });
        if (fresh) {
          await this.alerts.notifyAdmins(
            AdminAlertKind.GATEWAY_REFUND_FAILED,
            payment.id,
            `${provider} báo hoàn tiền thất bại cho giao dịch ${payment.txnRef} (mã ${cb.resultCode}). Giao dịch vẫn ở trạng thái đang hoàn tiền.`,
          );
        }
        return fresh ? 'OK' : 'ALREADY_PROCESSED';
      }
      // Refund reports carry the refunded total, checked in settlement (<= Payment.amount).
      if (cb.outcome !== 'REFUNDED' && cb.amount !== payment.amount) {
        this.logger.error(
          `${provider} callback amount ${cb.amount ?? 'invalid'} VND != ${payment.amount} VND for payment ${payment.id}`,
        );
        await this.record(provider, `${cb.eventKey}#amount`, true, cb.payload, {
          error: 'AMOUNT_MISMATCH',
        });
        return 'INVALID_AMOUNT';
      }
      if (cb.outcome === 'PENDING') {
        // In-progress report (e.g. MoMo 7000/9000): acknowledge, change nothing. A later callback
        // or reconcile-payments settles it. Not recorded, so the final event is never "duplicate".
        this.logger.log(`${provider} reports ${ref} in progress (${cb.resultCode})`);
        return 'OK';
      }

      const result = await this.settlement.settle(
        payment.id,
        {
          outcome: cb.outcome,
          amount: cb.amount,
          providerTxnId: cb.providerTxnId,
          paidAt: cb.paidAt,
          resultCode: cb.resultCode,
        },
        { provider, eventKey: cb.eventKey, payload: cb.payload },
      );
      switch (result.kind) {
        case 'APPLIED':
        case 'UNCHANGED':
          return 'OK';
        case 'DUPLICATE':
          return 'ALREADY_PROCESSED';
        case 'AMOUNT_MISMATCH':
          return 'INVALID_AMOUNT';
        case 'NOT_FOUND':
          return 'NOT_FOUND';
      }
    } catch (err) {
      this.logger.error(`${provider} callback for ${ref} failed`, err as Error);
      return 'ERROR';
    }
  }

  /**
   * Finds the callback's payment of this provider: by `paymentId` (then txnRef and the gateway
   * transaction id, when both sides have one, must match too), else by `txnRef`, else by the
   * gateway transaction id. Any mismatch counts as "not found": nothing is changed.
   */
  private async findPayment(provider: PaymentProvider, cb: VerifiedCallback) {
    const select = { id: true, provider: true, amount: true, txnRef: true, providerTxnId: true };
    let payment;
    if (cb.paymentId) {
      payment = await this.prisma.payment.findUnique({ where: { id: cb.paymentId }, select });
    } else if (cb.txnRef) {
      payment = await this.prisma.payment.findUnique({ where: { txnRef: cb.txnRef }, select });
    } else if (cb.providerTxnId) {
      payment = await this.prisma.payment.findFirst({
        where: { provider, providerTxnId: cb.providerTxnId },
        select,
      });
    }
    if (!payment || payment.provider !== provider) return null;
    if (cb.txnRef && payment.txnRef !== cb.txnRef) return null;
    if (cb.providerTxnId && payment.providerTxnId && payment.providerTxnId !== cb.providerTxnId) {
      return null;
    }
    return payment;
  }

  /** Audit row (best effort; duplicates are ignored). true when this call inserted it. */
  private async record(
    provider: PaymentProvider,
    eventKey: string,
    signatureValid: boolean,
    payload: Record<string, string>,
    extra: { error: string },
  ): Promise<boolean> {
    try {
      const { count } = await this.prisma.webhookEvent.createMany({
        data: [{ provider, eventKey, signatureValid, payload, error: extra.error }],
        skipDuplicates: true,
      });
      return count === 1;
    } catch (err) {
      this.logger.warn(`Failed to record ${provider} webhook event: ${(err as Error).message}`);
      return false;
    }
  }
}
