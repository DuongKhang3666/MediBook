/*
 * MoMo v2 result codes.
 * Reference: https://developers.momo.vn/v3/docs/payment/api/result-handling/resultcode/
 * (that host failed TLS validation while this was written, so the table follows MoMo's published
 * result-code list as documented for v2; re-check against the docs before going live).
 */
import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@medibook/shared';
import { type IpnAck, type ProviderTxnState } from '../../payment-provider.adapter';

/** 0: successful. */
export const MOMO_SUCCESS = 0;

/**
 * In progress, no state change (a later IPN or reconcile-payments settles it):
 * 1000 initiated, waiting for the user to confirm · 7000 being processed · 7002 being processed by
 * the payment instrument's provider · 8000 waiting for user confirmation (e.g. bank OTP) ·
 * 9000 authorized but not captured. We always create with autoCapture=true, so 9000 should not
 * reach us; if it does, nothing is booked until capture is confirmed by query (state PENDING).
 */
export const MOMO_PENDING_CODES: ReadonlySet<number> = new Set([1000, 7000, 7002, 8000, 9000]);

/** 42: invalid orderId or the order was not found (query API). */
export const MOMO_ORDER_NOT_FOUND = 42;

/**
 * Request-level errors where the query result says nothing about the payment itself:
 * 10 maintenance · 11 access denied · 12 unsupported API version · 13 merchant auth failed ·
 * 20 bad request format · 40 duplicated requestId · 43 a similar transaction is being processed ·
 * 99 unknown error.
 */
const MOMO_REQUEST_ERRORS: ReadonlySet<number> = new Set([10, 11, 12, 13, 20, 40, 43, 99]);

/**
 * Refund codes worth retrying (gateway busy / transient). Everything else (e.g. 11, 12, 13, 20,
 * 21 invalid amount, 22 amount out of range, 41 duplicated orderId, 42 order not found,
 * 1080 refund rejected, 1081 refund amount exceeds, 1088 not refundable) needs a human.
 */
export const MOMO_REFUND_RETRYABLE: ReadonlySet<number> = new Set([10, 40, 43, 99, 7000, 7002]);

export function momoCallbackOutcome(resultCode: number): 'SUCCEEDED' | 'FAILED' | 'PENDING' {
  if (resultCode === MOMO_SUCCESS) return 'SUCCEEDED';
  if (MOMO_PENDING_CODES.has(resultCode)) return 'PENDING';
  // Every other code closes the order unpaid (1001 insufficient funds, 1003 cancelled,
  // 1005 URL/QR expired, 1006 user declined, 1017 cancelled by partner, 4001, 4100, ...).
  return 'FAILED';
}

/** Query API `resultCode` -> state of the original payment. */
export function momoQueryState(resultCode: number): ProviderTxnState {
  if (resultCode === MOMO_SUCCESS) return 'SUCCEEDED';
  if (MOMO_PENDING_CODES.has(resultCode)) return 'PENDING';
  if (resultCode === MOMO_ORDER_NOT_FOUND) return 'NOT_FOUND';
  if (MOMO_REQUEST_ERRORS.has(resultCode)) return 'UNKNOWN';
  return 'FAILED';
}

/**
 * IPN reply: MoMo expects HTTP 204 (no body) once the partner handled the notification;
 * duplicates are handled too. A bad signature gets 400: the request is not from MoMo (or our
 * secret is wrong), and a non-2xx makes the failure visible on MoMo's side instead of being
 * silently acknowledged. Unknown order -> 404, amount mismatch -> 400, unexpected errors -> 500
 * (MoMo may re-deliver; reconcile-payments covers the case where it does not).
 */
export function momoIpnReply(ack: IpnAck): { status: number; code?: ErrorCode } {
  switch (ack) {
    case 'OK':
    case 'ALREADY_PROCESSED':
      return { status: HttpStatus.NO_CONTENT };
    case 'INVALID_SIGNATURE':
      return { status: HttpStatus.BAD_REQUEST, code: ErrorCode.INVALID_SIGNATURE };
    case 'INVALID_AMOUNT':
      return { status: HttpStatus.BAD_REQUEST, code: ErrorCode.PAYMENT_AMOUNT_MISMATCH };
    case 'NOT_FOUND':
      return { status: HttpStatus.NOT_FOUND, code: ErrorCode.NOT_FOUND };
    case 'RATE_LIMITED':
      return { status: HttpStatus.TOO_MANY_REQUESTS, code: ErrorCode.TOO_MANY_REQUESTS };
    case 'ERROR':
      return { status: HttpStatus.INTERNAL_SERVER_ERROR, code: ErrorCode.INTERNAL_ERROR };
  }
}
