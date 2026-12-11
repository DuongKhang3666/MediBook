/*
 * Signing rules of the offline DEMO gateway (NEXT_STEPS P0-2). There is no external
 * documentation: this file is the specification. Both strings are HMAC-SHA256 (hex, lowercase)
 * with PAYMENT_DEMO_SECRET. Each starts with its own tag, so a pay-link signature can never be
 * replayed as a callback signature (domain separation). Signatures are compared with
 * crypto.timingSafeEqual and never logged.
 *
 *   pay link : DEMO-PAY|{txnRef}|{amount}|{expiresAtMs}
 *   callback : DEMO-CB|{txnRef}|{amount}|{outcome}|{transId}|{paidAtMs or empty}
 */
import { createHmac } from 'node:crypto';
import { type DemoPaymentOutcome } from '@medibook/shared';
import { timingSafeEqualHex } from '../../raw-query';

export const DEMO_OUTCOMES: readonly DemoPaymentOutcome[] = ['SUCCESS', 'FAILED', 'CANCELLED'];

/** What the gateway POSTs back (JSON, every field a string). */
export interface DemoCallbackBody {
  txnRef: string;
  /** VND integer as a decimal string. */
  amount: string;
  outcome: DemoPaymentOutcome;
  /** Gateway transaction id. */
  transId: string;
  /** Epoch ms of the payment; empty unless SUCCESS. */
  paidAt: string;
  signature: string;
}

const CALLBACK_FIELDS = ['txnRef', 'amount', 'outcome', 'transId', 'paidAt', 'signature'] as const;
type CallbackField = (typeof CALLBACK_FIELDS)[number];

export function hmacSha256Hex(secret: string, data: string): string {
  return createHmac('sha256', secret).update(Buffer.from(data, 'utf-8')).digest('hex');
}

export function payLinkSignData(txnRef: string, amount: number, expiresAt: Date): string {
  return `DEMO-PAY|${txnRef}|${amount}|${expiresAt.getTime()}`;
}

export function signPayLink(secret: string, txnRef: string, amount: number, expiresAt: Date) {
  return hmacSha256Hex(secret, payLinkSignData(txnRef, amount, expiresAt));
}

export function verifyPayLink(
  secret: string,
  link: { txnRef: string; amount: number; expiresAt: Date },
  sig: string,
): boolean {
  return timingSafeEqualHex(signPayLink(secret, link.txnRef, link.amount, link.expiresAt), sig);
}

export function callbackSignData(f: Omit<Record<CallbackField, string>, 'signature'>): string {
  return `DEMO-CB|${f.txnRef}|${f.amount}|${f.outcome}|${f.transId}|${f.paidAt}`;
}

export function signCallback(
  secret: string,
  body: Omit<DemoCallbackBody, 'signature'>,
): DemoCallbackBody {
  return { ...body, signature: hmacSha256Hex(secret, callbackSignData(body)) };
}

/**
 * Reads the callback body as strings without trusting it: missing or non-string fields become
 * '' (and then fail the signature). Unknown fields are dropped.
 */
export function normalizeCallbackBody(body: unknown): Record<CallbackField, string> {
  const src = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const out = {} as Record<CallbackField, string>;
  for (const key of CALLBACK_FIELDS) {
    const v = src[key];
    out[key] = typeof v === 'string' ? v.slice(0, 200) : '';
  }
  return out;
}

export function verifyCallbackSignature(
  secret: string,
  fields: Record<CallbackField, string>,
): boolean {
  return timingSafeEqualHex(hmacSha256Hex(secret, callbackSignData(fields)), fields.signature);
}

/** Callback fields without the signature: safe to store and log. */
export function redactCallback(fields: Record<CallbackField, string>): Record<string, string> {
  const { signature: _signature, ...rest } = fields;
  return rest;
}
