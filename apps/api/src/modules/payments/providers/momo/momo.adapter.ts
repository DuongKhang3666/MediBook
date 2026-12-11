/*
 * MoMo payment gateway v2 adapter, requestType=captureWallet (SYSTEM_DESIGN 8.3).
 *
 * Docs: https://developers.momo.vn/v3/docs/payment/api/wallet/onetime/ (create, IPN, redirect),
 * https://developers.momo.vn/v3/docs/payment/api/payment-api/query/ and .../refund/.
 * Signature field orders and endpoints: see momo-signing.ts (cross-checked with MoMo's official
 * samples on github.com/momo-wallet). Never logs the secret key or any signature.
 */
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Payment, PaymentProvider } from '@prisma/client';
import { GATEWAY_TIMEOUT_MS, HTTP_FETCH, type HttpFetch } from '../../http-fetch';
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
import { parseQueryParams } from '../../raw-query';
import {
  MOMO_REFUND_RETRYABLE,
  MOMO_SUCCESS,
  momoCallbackOutcome,
  momoQueryState,
} from './momo-codes';
import {
  MOMO_CALLBACK_KEYS,
  MOMO_SIGNATURE_FIELDS,
  normalizeMomoBody,
  redactMomoParams,
  signMomo,
  verifyMomoSignature,
} from './momo-signing';
import { MOMO_CONFIG, type MomoConfig } from './momo.config';

const API = '/v2/gateway/api';
/** MoMo orderId rule: alphanumerics, optionally joined by - _ . ; at most 50 chars. */
const ORDER_ID = /^[0-9a-zA-Z]([-_.]*[0-9a-zA-Z]+)*$/;
const MIN_EXPIRE_MINUTES = 1;

type JsonRecord = Record<string, unknown>;

/**
 * `orderExpireTime` (minutes) so the MoMo order dies with the hold: whole minutes left, rounded
 * DOWN so the link never outlives the hold by a full minute, and at least 1 (MoMo's unit is the
 * minute). POST /payments refuses holds with < 30 s left, so the overshoot is under a minute; a
 * payment that still lands after the hold ended goes through the usual late-IPN path (confirm if
 * the slot is free, else refund).
 */
export function momoExpireMinutes(expiresAt: Date, now: Date = new Date()): number {
  const minutes = Math.floor((expiresAt.getTime() - now.getTime()) / 60_000);
  return Math.max(MIN_EXPIRE_MINUTES, minutes);
}

/** Deterministic refund orderId: MoMo rejects a reused orderId (41), so a refund cannot run twice. */
export function momoRefundOrderId(txnRef: string): string {
  return `${txnRef}-RF`;
}

@Injectable()
export class MomoAdapter implements PaymentProviderAdapter {
  readonly provider = PaymentProvider.MOMO;
  private readonly logger = new Logger(MomoAdapter.name);

  constructor(
    @Inject(MOMO_CONFIG) private readonly config: MomoConfig | null,
    @Inject(HTTP_FETCH) private readonly http: HttpFetch,
  ) {}

  isConfigured(): boolean {
    return this.config !== null;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const cfg = this.cfg();
    const { payment } = input;
    const values = {
      accessKey: cfg.accessKey,
      amount: payment.amount,
      extraData: '',
      ipnUrl: cfg.ipnUrl,
      orderId: payment.txnRef,
      orderInfo: `Thanh toán lịch khám ${input.appointment.code}`,
      partnerCode: cfg.partnerCode,
      redirectUrl: cfg.redirectUrl,
      requestId: randomUUID(),
      requestType: 'captureWallet',
    };
    const res = await this.post('/create', {
      partnerCode: values.partnerCode,
      requestType: values.requestType,
      ipnUrl: values.ipnUrl,
      redirectUrl: values.redirectUrl,
      orderId: values.orderId,
      amount: values.amount,
      orderInfo: values.orderInfo,
      requestId: values.requestId,
      extraData: values.extraData,
      autoCapture: true,
      lang: 'vi',
      orderExpireTime: momoExpireMinutes(input.expiresAt),
      signature: signMomo(cfg.secretKey, values, MOMO_SIGNATURE_FIELDS.create),
    });
    const code = num(res.resultCode);
    const payUrl = typeof res.payUrl === 'string' ? res.payUrl : '';
    if (code !== MOMO_SUCCESS || !payUrl.startsWith('https://')) {
      throw new PaymentProviderError(`MoMo create ${payment.txnRef}: resultCode ${code ?? '-'}`);
    }
    if (str(res.orderId) !== payment.txnRef) {
      throw new PaymentProviderError('MoMo create answered for another orderId');
    }
    return { payUrl, clientSecret: null, providerTxnId: null };
  }

  /** IPN (`body`: parsed JSON) or redirect (`query`: raw query string); same signature. */
  verifyCallback(raw: RawCallback): CallbackVerification {
    const cfg = this.cfg();
    const parsed =
      raw.query !== undefined
        ? parseQueryParams(raw.query, (k) => MOMO_CALLBACK_KEYS.has(k))
        : normalizeMomoBody(raw.body);
    if (!parsed.ok) return { valid: false, reason: parsed.reason, payload: {} };
    const params = parsed.params;
    const payload = redactMomoParams(params);
    // Signature first: nothing else is trusted before this.
    const signed = verifyMomoSignature(
      cfg.secretKey,
      { ...params, accessKey: cfg.accessKey },
      MOMO_SIGNATURE_FIELDS.callback,
      params.signature,
    );
    if (!signed) return { valid: false, reason: 'BAD_SIGNATURE', payload };
    if (params.partnerCode !== cfg.partnerCode) {
      return { valid: false, reason: 'PARTNER_CODE_MISMATCH', payload };
    }
    const orderId = params.orderId ?? '';
    if (orderId.length > 50 || !ORDER_ID.test(orderId)) {
      return { valid: false, reason: 'BAD_ORDER_ID', payload };
    }
    const resultCode = /^\d{1,6}$/.test(params.resultCode ?? '') ? Number(params.resultCode) : NaN;
    if (Number.isNaN(resultCode)) return { valid: false, reason: 'BAD_RESULT_CODE', payload };

    const transId = params.transId ?? '';
    const responseTime = Number(params.responseTime);
    return {
      valid: true,
      callback: {
        eventKey: `${orderId}:${transId}:${resultCode}`,
        txnRef: orderId,
        amount: parseVnd(params.amount),
        outcome: momoCallbackOutcome(resultCode),
        providerTxnId: /^\d{1,20}$/.test(transId) && transId !== '0' ? transId : null,
        paidAt:
          Number.isSafeInteger(responseTime) && responseTime > 0 ? new Date(responseTime) : null,
        resultCode: String(resultCode),
        payload,
      },
    };
  }

  /**
   * Query API. MoMo's v2 query response is not signed; HTTPS authenticates it, and orderId,
   * partnerCode and (downstream) the amount are cross-checked.
   */
  async queryTransaction(payment: Payment): Promise<ProviderTxnStatus> {
    const cfg = this.cfg();
    const values = {
      accessKey: cfg.accessKey,
      orderId: payment.txnRef,
      partnerCode: cfg.partnerCode,
      requestId: randomUUID(),
    };
    const res = await this.post('/query', {
      partnerCode: values.partnerCode,
      requestId: values.requestId,
      orderId: values.orderId,
      lang: 'vi',
      signature: signMomo(cfg.secretKey, values, MOMO_SIGNATURE_FIELDS.query),
    });
    const code = num(res.resultCode);
    if (code === null) throw new PaymentProviderError('MoMo query: no resultCode');
    if (res.orderId !== undefined && str(res.orderId) !== payment.txnRef) {
      throw new PaymentProviderError('MoMo query answered for another orderId');
    }
    if (res.partnerCode !== undefined && str(res.partnerCode) !== cfg.partnerCode) {
      throw new PaymentProviderError('MoMo query answered for another partnerCode');
    }
    const transId = str(res.transId);
    const base = {
      amount: parseVnd(str(res.amount)),
      providerTxnId: /^\d{1,20}$/.test(transId) && transId !== '0' ? transId : null,
      paidAt: num(res.responseTime) ? new Date(num(res.responseTime)!) : null,
      resultCode: String(code),
    };
    if (code === MOMO_SUCCESS && hasSuccessfulRefund(res.refundTrans)) {
      return { ...base, state: 'REFUNDED' };
    }
    const state = momoQueryState(code);
    if (state === 'UNKNOWN') this.logger.warn(`query ${payment.txnRef}: resultCode=${code}`);
    return { ...base, state };
  }

  async refund(payment: Payment, amount: number, reason: string): Promise<RefundResult> {
    const cfg = this.cfg();
    let transId = payment.providerTxnId;
    if (!transId) transId = (await this.queryTransaction(payment)).providerTxnId;
    if (!transId || !/^\d{1,16}$/.test(transId) || !Number.isSafeInteger(Number(transId))) {
      throw new PaymentProviderError(`MoMo refund ${payment.txnRef}: no usable transId`, false);
    }
    const values = {
      accessKey: cfg.accessKey,
      amount,
      description: `Hoan tien ${payment.txnRef} ${reason}`.slice(0, 255),
      orderId: momoRefundOrderId(payment.txnRef),
      partnerCode: cfg.partnerCode,
      requestId: randomUUID(),
      transId,
    };
    const res = await this.post('/refund', {
      partnerCode: values.partnerCode,
      orderId: values.orderId,
      requestId: values.requestId,
      amount: values.amount,
      transId: Number(transId),
      lang: 'vi',
      description: values.description,
      signature: signMomo(cfg.secretKey, values, MOMO_SIGNATURE_FIELDS.refund),
    });
    const code = num(res.resultCode);
    if (code !== MOMO_SUCCESS) {
      this.logger.warn(`refund ${payment.txnRef}: resultCode=${code ?? '-'}`);
      return {
        ok: false,
        retryable: code === null || MOMO_REFUND_RETRYABLE.has(code),
        providerRefundId: null,
        resultCode: String(code ?? ''),
      };
    }
    return {
      ok: true,
      retryable: false,
      providerRefundId: str(res.transId) || null,
      resultCode: String(code),
    };
  }

  private cfg(): MomoConfig {
    if (!this.config) throw new PaymentProviderError('MoMo is not configured', false);
    return this.config;
  }

  private async post(path: string, body: JsonRecord): Promise<JsonRecord> {
    let res: Response;
    try {
      res = await this.http(`${this.cfg().endpoint}${API}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });
    } catch (err) {
      throw new PaymentProviderError(`MoMo API unreachable: ${(err as Error).message}`);
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new PaymentProviderError(`MoMo API HTTP ${res.status}: invalid JSON`);
    }
    // MoMo reports business errors as JSON with a resultCode, sometimes with a 4xx status.
    if (!json || typeof json !== 'object') {
      throw new PaymentProviderError(`MoMo API HTTP ${res.status}: no body`);
    }
    return json as JsonRecord;
  }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
  if (typeof v === 'string' && /^-?\d{1,15}$/.test(v)) return Number(v);
  return null;
}

/** VND integer amount; null when malformed. */
function parseVnd(value: string | undefined): number | null {
  return value && /^\d{1,12}$/.test(value) ? Number(value) : null;
}

function hasSuccessfulRefund(refundTrans: unknown): boolean {
  return (
    Array.isArray(refundTrans) &&
    refundTrans.some(
      (r) => !!r && typeof r === 'object' && num((r as JsonRecord).resultCode) === MOMO_SUCCESS,
    )
  );
}
