import { timingSafeEqual } from 'node:crypto';
import { type Request } from 'express';

/** Raw query string of the request (no "?"): signatures are checked on the bytes the gateway sent. */
export function rawQuery(req: Request): string {
  const url = req.originalUrl;
  const i = url.indexOf('?');
  return i === -1 ? '' : url.slice(i + 1);
}

export type ParsedParams =
  { ok: true; params: Record<string, string> } | { ok: false; reason: string };

/**
 * Parses a raw query string keeping only `accept(key)` keys. Duplicate keys and malformed
 * percent-encoding are rejected instead of being turned into arrays/objects by Express.
 */
export function parseQueryParams(rawQuery: string, accept: (key: string) => boolean): ParsedParams {
  const params: Record<string, string> = {};
  const query = rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery;
  if (query.length > 8192) return { ok: false, reason: 'QUERY_TOO_LONG' };
  for (const pair of query.split('&')) {
    if (pair === '') continue;
    const eq = pair.indexOf('=');
    let key: string;
    let value: string;
    try {
      key = decodeURIComponent((eq === -1 ? pair : pair.slice(0, eq)).replace(/\+/g, ' '));
      value = decodeURIComponent((eq === -1 ? '' : pair.slice(eq + 1)).replace(/\+/g, ' '));
    } catch {
      return { ok: false, reason: 'MALFORMED_QUERY' };
    }
    if (!accept(key)) continue;
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return { ok: false, reason: 'DUPLICATE_PARAM' };
    }
    params[key] = value;
  }
  return { ok: true, params };
}

/** Constant-time comparison of two hex digests of the same length (case-insensitive). */
export function timingSafeEqualHex(expectedHex: string, givenHex: string): boolean {
  const hex = /^[0-9a-fA-F]+$/;
  if (!hex.test(expectedHex) || !hex.test(givenHex) || expectedHex.length % 2 !== 0) return false;
  if (expectedHex.length !== givenHex.length) return false;
  return timingSafeEqual(
    Buffer.from(expectedHex.toLowerCase(), 'hex'),
    Buffer.from(givenHex.toLowerCase(), 'hex'),
  );
}
