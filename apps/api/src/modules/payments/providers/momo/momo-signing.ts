/*
 * MoMo payment gateway v2 signing (pure functions).
 *
 * References (developers.momo.vn currently serves a certificate for *.mservice.com.vn only, so
 * the field orders were taken from MoMo's official samples, which follow the v2 docs):
 * - Docs: https://developers.momo.vn/v3/docs/payment/api/wallet/onetime/ (create, IPN, redirect),
 *   https://developers.momo.vn/v3/docs/payment/api/payment-api/query/,
 *   https://developers.momo.vn/v3/docs/payment/api/payment-api/refund/,
 *   https://developers.momo.vn/v3/docs/payment/api/other/signature/ (HMAC_SHA256, key=value&...)
 * - Create rawSignature: https://github.com/momo-wallet/payment/blob/master/nodejs/MoMo.js
 * - IPN / redirect rawSignature: https://github.com/momo-wallet/payment/blob/master/php/PayMoMo/ipn_momo.php
 *   and .../php/PayMoMo/result.php
 * - Query / refund rawSignature and endpoints:
 *   https://github.com/momo-wallet/java/blob/master/src/main/java/com/mservice/processor/QueryTransactionStatus.java
 *   https://github.com/momo-wallet/java/blob/master/src/main/java/com/mservice/processor/RefundTransaction.java
 *
 * rawSignature = "k1=v1&k2=v2..." in the fixed order below, values as-is (no URL encoding),
 * signature = HMAC-SHA256(secretKey, rawSignature) as lowercase hex.
 */
import { createHmac } from 'node:crypto';
import { timingSafeEqualHex } from '../../raw-query';

export const MOMO_SIGNATURE_FIELDS = {
  create: [
    'accessKey',
    'amount',
    'extraData',
    'ipnUrl',
    'orderId',
    'orderInfo',
    'partnerCode',
    'redirectUrl',
    'requestId',
    'requestType',
  ],
  /** IPN body and the redirect (return URL) query are signed the same way. */
  callback: [
    'accessKey',
    'amount',
    'extraData',
    'message',
    'orderId',
    'orderInfo',
    'orderType',
    'partnerCode',
    'payType',
    'requestId',
    'responseTime',
    'resultCode',
    'transId',
  ],
  query: ['accessKey', 'orderId', 'partnerCode', 'requestId'],
  refund: ['accessKey', 'amount', 'description', 'orderId', 'partnerCode', 'requestId', 'transId'],
} as const;

/** Fields MoMo sends in an IPN / redirect (everything signed except accessKey, plus signature). */
export const MOMO_CALLBACK_KEYS: ReadonlySet<string> = new Set([
  ...MOMO_SIGNATURE_FIELDS.callback.filter((k) => k !== 'accessKey'),
  'signature',
]);

export type MomoValues = Record<string, string | number | undefined>;

export function buildRawSignature(values: MomoValues, fields: readonly string[]): string {
  return fields.map((f) => `${f}=${values[f] ?? ''}`).join('&');
}

export function hmacSha256Hex(secret: string, data: string): string {
  return createHmac('sha256', secret).update(Buffer.from(data, 'utf-8')).digest('hex');
}

export function signMomo(secret: string, values: MomoValues, fields: readonly string[]): string {
  return hmacSha256Hex(secret, buildRawSignature(values, fields));
}

/** Constant-time check of a callback's `signature` (64 hex chars). */
export function verifyMomoSignature(
  secret: string,
  values: MomoValues,
  fields: readonly string[],
  given: string | undefined,
): boolean {
  if (!given || !/^[0-9a-fA-F]{64}$/.test(given)) return false;
  return timingSafeEqualHex(signMomo(secret, values, fields), given);
}

/**
 * Normalises an IPN JSON body into string values for the known callback keys. Numbers (amount,
 * transId, resultCode, responseTime) become their decimal strings, which is what MoMo signs.
 * Objects, arrays, booleans and unsafe integers are rejected.
 */
export function normalizeMomoBody(
  body: unknown,
): { ok: true; params: Record<string, string> } | { ok: false; reason: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, reason: 'NOT_AN_OBJECT' };
  }
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (!MOMO_CALLBACK_KEYS.has(key)) continue;
    if (typeof value === 'string') params[key] = value;
    else if (typeof value === 'number' && Number.isSafeInteger(value)) params[key] = String(value);
    else if (value === null) params[key] = '';
    else return { ok: false, reason: `BAD_FIELD_${key}` };
  }
  return { ok: true, params };
}

/** Callback fields without the signature, values capped: safe to store and log. */
export function redactMomoParams(params: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (k === 'signature') continue;
    out[k] = v.length > 300 ? `${v.slice(0, 300)}...` : v;
  }
  return out;
}
