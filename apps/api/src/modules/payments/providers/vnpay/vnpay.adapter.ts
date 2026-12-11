/*
 * VNPay 2.1.0 adapter (SYSTEM_DESIGN 8.2).
 *
 * Docs used:
 * - Pay URL, IPN, return URL, codes: https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html
 * - querydr / refund: https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr&refund.html
 *
 * Never logs the hash secret, vnp_SecureHash or full callback payloads.
 */
import { randomBytes } from 'node:crypto';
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
import { isVnpSuccess, VNP_REFUND_FATAL_CODES, vnpTxnStatusToState } from './vnpay-codes';
import {
  buildPaymentUrl,
  formatVnpDate,
  fromVnpAmount,
  parseVnpDate,
  parseVnpQuery,
  PIPE_ORDER,
  pipeFields,
  redactVnpParams,
  safeEqualHex,
  signPipeData,
  toVnpAmount,
  VNPAY_VERSION,
  type VnpParams,
  verifyVnpSignature,
} from './vnpay-signing';
import { VNPAY_CONFIG, type VnpayConfig } from './vnpay.config';

/**
 * querydr/refund require "the IP of the server calling the API". The API does not know its public
 * egress IP; VNPay sandbox accepts any well-formed address.
 * TODO(deploy): set the real egress IP if production VNPay checks it.
 */
const SERVER_IP = '127.0.0.1';
const TXN_REF = /^[0-9A-Za-z]{1,100}$/;

type JsonRecord = Record<string, unknown>;

@Injectable()
export class VnpayAdapter implements PaymentProviderAdapter {
  readonly provider = PaymentProvider.VNPAY;
  private readonly logger = new Logger(VnpayAdapter.name);

  constructor(
    @Inject(VNPAY_CONFIG) private readonly config: VnpayConfig | null,
    @Inject(HTTP_FETCH) private readonly http: HttpFetch,
  ) {}

  isConfigured(): boolean {
    return this.config !== null;
  }

  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const cfg = this.cfg();
    const { payment } = input;
    const params: VnpParams = {
      vnp_Version: VNPAY_VERSION,
      vnp_Command: 'pay',
      vnp_TmnCode: cfg.tmnCode,
      vnp_Amount: toVnpAmount(payment.amount),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: payment.txnRef,
      // No diacritics or special characters (docs); the code is [A-Z0-9].
      vnp_OrderInfo: sanitizeOrderInfo(`Thanh toan lich kham ${input.appointment.code}`),
      vnp_OrderType: 'other',
      vnp_Locale: 'vn',
      vnp_ReturnUrl: cfg.returnUrl,
      vnp_IpAddr: normalizeIp(input.clientIp),
      // querydr/refund must send this exact value again as vnp_TransactionDate, so it is derived
      // from the stored Payment.createdAt rather than "now".
      vnp_CreateDate: formatVnpDate(payment.createdAt),
      vnp_ExpireDate: formatVnpDate(input.expiresAt),
    };
    return Promise.resolve({
      payUrl: buildPaymentUrl(cfg.paymentUrl, params, cfg.hashSecret),
      clientSecret: null,
      providerTxnId: null,
    });
  }

  /** IPN and return URL carry the same signed query string. */
  verifyCallback(raw: RawCallback): CallbackVerification {
    const cfg = this.cfg();
    const parsed = parseVnpQuery(raw.query ?? '');
    if (!parsed.ok) return { valid: false, reason: parsed.reason, payload: {} };
    const params = parsed.params;
    const payload = redactVnpParams(params);
    // Signature first: nothing else in the query is trusted before this.
    if (!verifyVnpSignature(params, cfg.hashSecret)) {
      return { valid: false, reason: 'BAD_SIGNATURE', payload };
    }
    if (params.vnp_TmnCode !== cfg.tmnCode) {
      return { valid: false, reason: 'TMN_CODE_MISMATCH', payload };
    }
    const txnRef = params.vnp_TxnRef ?? '';
    if (!TXN_REF.test(txnRef)) return { valid: false, reason: 'BAD_TXN_REF', payload };

    const responseCode = params.vnp_ResponseCode ?? '';
    const txnStatus = params.vnp_TransactionStatus ?? '';
    const transactionNo = params.vnp_TransactionNo ?? '';
    return {
      valid: true,
      callback: {
        eventKey: `${txnRef}:${transactionNo}:${responseCode}:${txnStatus}`,
        txnRef,
        amount: fromVnpAmount(params.vnp_Amount),
        outcome: isVnpSuccess(responseCode, txnStatus) ? 'SUCCEEDED' : 'FAILED',
        providerTxnId: transactionNo && transactionNo !== '0' ? transactionNo : null,
        paidAt: parseVnpDate(params.vnp_PayDate),
        resultCode: `${responseCode}/${txnStatus}`,
        payload,
      },
    };
  }

  async queryTransaction(payment: Payment): Promise<ProviderTxnStatus> {
    const cfg = this.cfg();
    const body: Record<string, string> = {
      vnp_RequestId: newRequestId(),
      vnp_Version: VNPAY_VERSION,
      vnp_Command: 'querydr',
      vnp_TmnCode: cfg.tmnCode,
      vnp_TxnRef: payment.txnRef,
      vnp_OrderInfo: sanitizeOrderInfo(`Truy van giao dich ${payment.txnRef}`),
      vnp_TransactionDate: formatVnpDate(payment.createdAt),
      vnp_CreateDate: formatVnpDate(new Date()),
      vnp_IpAddr: SERVER_IP,
    };
    if (payment.providerTxnId) body.vnp_TransactionNo = payment.providerTxnId;
    body.vnp_SecureHash = signPipeData(cfg.hashSecret, pipeFields(body, PIPE_ORDER.queryRequest));

    const res = await this.post(body);
    const code = str(res.vnp_ResponseCode);
    if (code === '91') {
      return {
        state: 'NOT_FOUND',
        amount: null,
        providerTxnId: null,
        paidAt: null,
        resultCode: code,
      };
    }
    if (code !== '00') {
      this.logger.warn(`querydr ${payment.txnRef}: vnp_ResponseCode=${code || '-'}`);
      return {
        state: 'UNKNOWN',
        amount: null,
        providerTxnId: null,
        paidAt: null,
        resultCode: code,
      };
    }
    // A "00" answer decides money movements: its checksum must be valid.
    this.assertResponseHash(res, PIPE_ORDER.queryResponse, 'querydr');
    if (str(res.vnp_TxnRef) !== payment.txnRef) {
      throw new PaymentProviderError('querydr answered for another vnp_TxnRef');
    }
    const status = str(res.vnp_TransactionStatus);
    const transactionNo = str(res.vnp_TransactionNo);
    return {
      state: vnpTxnStatusToState(status),
      amount: fromVnpAmount(str(res.vnp_Amount)),
      providerTxnId: transactionNo && transactionNo !== '0' ? transactionNo : null,
      paidAt: parseVnpDate(str(res.vnp_PayDate)),
      resultCode: `${code}/${status}`,
    };
  }

  async refund(payment: Payment, amount: number, reason: string): Promise<RefundResult> {
    const cfg = this.cfg();
    const body: Record<string, string> = {
      vnp_RequestId: newRequestId(),
      vnp_Version: VNPAY_VERSION,
      vnp_Command: 'refund',
      vnp_TmnCode: cfg.tmnCode,
      // 02 full, 03 partial.
      vnp_TransactionType: amount === payment.amount ? '02' : '03',
      vnp_TxnRef: payment.txnRef,
      vnp_Amount: toVnpAmount(amount),
      vnp_OrderInfo: sanitizeOrderInfo(`Hoan tien ${payment.txnRef} ${reason}`),
      // Optional per the docs; VNPay's own demo sends "0" when unknown.
      vnp_TransactionNo: payment.providerTxnId ?? '0',
      vnp_TransactionDate: formatVnpDate(payment.createdAt),
      vnp_CreateBy: 'medibook-system',
      vnp_CreateDate: formatVnpDate(new Date()),
      vnp_IpAddr: SERVER_IP,
    };
    body.vnp_SecureHash = signPipeData(cfg.hashSecret, pipeFields(body, PIPE_ORDER.refundRequest));

    const res = await this.post(body);
    const code = str(res.vnp_ResponseCode);
    if (code !== '00') {
      this.logger.warn(`refund ${payment.txnRef}: vnp_ResponseCode=${code || '-'}`);
      return {
        ok: false,
        retryable: !VNP_REFUND_FATAL_CODES.has(code),
        providerRefundId: null,
        resultCode: code,
      };
    }
    this.assertResponseHash(res, PIPE_ORDER.refundResponse, 'refund');
    return {
      ok: true,
      retryable: false,
      providerRefundId: str(res.vnp_TransactionNo) || null,
      resultCode: code,
    };
  }

  private cfg(): VnpayConfig {
    if (!this.config) throw new PaymentProviderError('VNPay is not configured', false);
    return this.config;
  }

  private async post(body: Record<string, string>): Promise<JsonRecord> {
    let res: Response;
    try {
      res = await this.http(this.cfg().apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });
    } catch (err) {
      throw new PaymentProviderError(`VNPay API unreachable: ${(err as Error).message}`);
    }
    if (!res.ok) throw new PaymentProviderError(`VNPay API HTTP ${res.status}`);
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new PaymentProviderError('VNPay API returned invalid JSON');
    }
    if (!json || typeof json !== 'object') throw new PaymentProviderError('VNPay API: no body');
    return json as JsonRecord;
  }

  private assertResponseHash(res: JsonRecord, order: readonly string[], what: string): void {
    const given = str(res.vnp_SecureHash);
    const expected = signPipeData(this.cfg().hashSecret, pipeFields(res, order));
    if (!safeEqualHex(expected, given)) {
      throw new PaymentProviderError(`VNPay ${what} response checksum is invalid`);
    }
  }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

/** Alphanumeric[1,32], unique per day. */
function newRequestId(): string {
  return randomBytes(12).toString('hex');
}

/** VNPay order info: ASCII letters, digits and spaces only, at most 255 chars. */
export function sanitizeOrderInfo(text: string): string {
  const ascii = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^0-9A-Za-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (ascii || 'MediBook').slice(0, 255);
}

/** Express gives "::ffff:1.2.3.4" for IPv4 clients on a dual-stack socket. */
export function normalizeIp(ip: string | undefined): string {
  const value = (ip ?? '').replace(/^::ffff:/, '').trim();
  return value.length >= 7 && value.length <= 45 ? value : '127.0.0.1';
}
