/*
 * VNPay 2.1.0 signing helpers (pure functions).
 *
 * Docs used:
 * - Payment URL, IPN, return URL, response codes:
 *   https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html
 * - querydr / refund (pipe-joined checksum data, JSON over POST):
 *   https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr&refund.html
 *
 * Pay URL / IPN / return: HMAC-SHA512 (hex) over the `vnp_*` params sorted by name, each key and
 * value URL-encoded with encodeURIComponent and "%20" -> "+" (the official Node.js sample's
 * `sortObject` + `querystring.stringify(..., { encode: false })`). `vnp_SecureHash` and
 * `vnp_SecureHashType` are excluded.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/** VNPay dates are GMT+7 (Vietnam has no DST). Independent of CLINIC_TIMEZONE. */
export const VNPAY_TIMEZONE = 'Asia/Ho_Chi_Minh';
export const VNPAY_VERSION = '2.1.0';
const SECURE_HASH = 'vnp_SecureHash';
const SECURE_HASH_TYPE = 'vnp_SecureHashType';
const HEX_SHA512 = /^[0-9a-fA-F]{128}$/;

export type VnpParams = Record<string, string>;

/** `yyyyMMddHHmmss` in GMT+7. */
export function formatVnpDate(date: Date): string {
  return formatInTimeZone(date, VNPAY_TIMEZONE, 'yyyyMMddHHmmss');
}

/** Parses a GMT+7 `yyyyMMddHHmmss`; null when malformed. */
export function parseVnpDate(value: string | undefined): Date | null {
  const m = value ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value) : null;
  if (!m) return null;
  const date = fromZonedTime(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`, VNPAY_TIMEZONE);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** encodeURIComponent with spaces as "+" (VNPay Node.js sample). */
function encodeNode(value: string): string {
  return encodeURIComponent(value).replace(/%20/g, '+');
}

/** PHP `urlencode` (VNPay PHP sample): additionally encodes ! ' ( ) * ~. */
function encodePhp(value: string): string {
  return encodeNode(value).replace(
    /[!'()*~]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** The signed string: sorted `key=value` pairs joined by "&", hash fields excluded. */
export function buildSignData(params: VnpParams, encode: (v: string) => string = encodeNode) {
  return Object.keys(params)
    .filter((k) => k !== SECURE_HASH && k !== SECURE_HASH_TYPE)
    .sort()
    .map((k) => `${encode(k)}=${encode(params[k] ?? '')}`)
    .join('&');
}

export function hmacSha512(secret: string, data: string): string {
  return createHmac('sha512', secret).update(Buffer.from(data, 'utf-8')).digest('hex');
}

/** Pay URL: `{base}?{signData}&vnp_SecureHash={hmac}`. */
export function buildPaymentUrl(baseUrl: string, params: VnpParams, secret: string): string {
  const signData = buildSignData(params);
  return `${baseUrl}?${signData}&${SECURE_HASH}=${hmacSha512(secret, signData)}`;
}

/** Constant-time comparison of two hex digests (case-insensitive). */
export function safeEqualHex(expectedHex: string, givenHex: string): boolean {
  if (!HEX_SHA512.test(givenHex) || !HEX_SHA512.test(expectedHex)) return false;
  const a = Buffer.from(expectedHex.toLowerCase(), 'hex');
  const b = Buffer.from(givenHex.toLowerCase(), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export type ParsedQuery = { ok: true; params: VnpParams } | { ok: false; reason: string };

/**
 * Parses a raw query string into its `vnp_*` params (other keys are ignored, as they are not
 * signed by VNPay). Rejects duplicate keys and malformed percent-encoding instead of letting
 * Express turn them into arrays/objects.
 */
export function parseVnpQuery(rawQuery: string): ParsedQuery {
  const params: VnpParams = {};
  const query = rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery;
  if (query.length > 8192) return { ok: false, reason: 'QUERY_TOO_LONG' };
  for (const pair of query.split('&')) {
    if (pair === '') continue;
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? '' : pair.slice(eq + 1);
    let key: string;
    let value: string;
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      value = decodeURIComponent(rawValue.replace(/\+/g, ' '));
    } catch {
      return { ok: false, reason: 'MALFORMED_QUERY' };
    }
    if (!key.startsWith('vnp_')) continue;
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return { ok: false, reason: 'DUPLICATE_PARAM' };
    }
    params[key] = value;
  }
  return { ok: true, params };
}

/**
 * Verifies `vnp_SecureHash` over the other `vnp_*` params. The Node.js-style encoding is the
 * reference; the PHP-style variant is also accepted when it differs (only for values containing
 * ! ' ( ) * ~), since VNPay's own samples disagree there. Both are keyed with our secret.
 */
export function verifyVnpSignature(params: VnpParams, secret: string): boolean {
  const given = params[SECURE_HASH];
  if (!given) return false;
  const nodeData = buildSignData(params, encodeNode);
  let ok = safeEqualHex(hmacSha512(secret, nodeData), given);
  const phpData = buildSignData(params, encodePhp);
  if (phpData !== nodeData) ok = safeEqualHex(hmacSha512(secret, phpData), given) || ok;
  return ok;
}

/** Callback fields without the signature: safe to log and store (SYSTEM_DESIGN 8.5.6). */
export function redactVnpParams(params: VnpParams): VnpParams {
  const out: VnpParams = {};
  let count = 0;
  for (const [k, v] of Object.entries(params)) {
    if (k === SECURE_HASH || k === SECURE_HASH_TYPE) continue;
    if (++count > 40) break;
    out[k] = v.length > 300 ? `${v.slice(0, 300)}...` : v;
  }
  return out;
}

/** querydr / refund: HMAC-SHA512 over the fields joined by "|" in the documented order. */
export function signPipeData(secret: string, fields: readonly (string | undefined)[]): string {
  return hmacSha512(secret, fields.map((f) => f ?? '').join('|'));
}

/** Field order of the checksum data (request and response) for querydr and refund. */
export const PIPE_ORDER = {
  queryRequest: [
    'vnp_RequestId',
    'vnp_Version',
    'vnp_Command',
    'vnp_TmnCode',
    'vnp_TxnRef',
    'vnp_TransactionDate',
    'vnp_CreateDate',
    'vnp_IpAddr',
    'vnp_OrderInfo',
  ],
  queryResponse: [
    'vnp_ResponseId',
    'vnp_Command',
    'vnp_ResponseCode',
    'vnp_Message',
    'vnp_TmnCode',
    'vnp_TxnRef',
    'vnp_Amount',
    'vnp_BankCode',
    'vnp_PayDate',
    'vnp_TransactionNo',
    'vnp_TransactionType',
    'vnp_TransactionStatus',
    'vnp_OrderInfo',
    'vnp_PromotionCode',
    'vnp_PromotionAmount',
  ],
  refundRequest: [
    'vnp_RequestId',
    'vnp_Version',
    'vnp_Command',
    'vnp_TmnCode',
    'vnp_TransactionType',
    'vnp_TxnRef',
    'vnp_Amount',
    'vnp_TransactionNo',
    'vnp_TransactionDate',
    'vnp_CreateBy',
    'vnp_CreateDate',
    'vnp_IpAddr',
    'vnp_OrderInfo',
  ],
  refundResponse: [
    'vnp_ResponseId',
    'vnp_Command',
    'vnp_ResponseCode',
    'vnp_Message',
    'vnp_TmnCode',
    'vnp_TxnRef',
    'vnp_Amount',
    'vnp_BankCode',
    'vnp_PayDate',
    'vnp_TransactionNo',
    'vnp_TransactionType',
    'vnp_TransactionStatus',
    'vnp_OrderInfo',
  ],
} as const;

export function pipeFields(
  source: Record<string, unknown>,
  order: readonly string[],
): (string | undefined)[] {
  return order.map((k) => {
    const v = source[k];
    if (v === undefined || v === null) return undefined;
    return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined;
  });
}

/** VND -> vnp_Amount (x100, integer). */
export function toVnpAmount(vnd: number): string {
  if (!Number.isSafeInteger(vnd) || vnd <= 0) throw new Error(`Invalid VND amount ${vnd}`);
  return String(vnd * 100);
}

/** vnp_Amount -> VND; null unless a whole number of VND. */
export function fromVnpAmount(value: string | number | undefined): number | null {
  const str = typeof value === 'number' ? String(value) : value;
  if (!str || !/^\d{1,15}$/.test(str)) return null;
  const n = Number(str);
  return n % 100 === 0 ? n / 100 : null;
}
