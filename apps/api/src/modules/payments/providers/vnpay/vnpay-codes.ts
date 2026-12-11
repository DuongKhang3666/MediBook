/*
 * VNPay code tables (docs: https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html and
 * https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr&refund.html).
 */
import { type IpnAck, type ProviderTxnState } from '../../payment-provider.adapter';

export interface VnpayIpnReply {
  RspCode: '00' | '01' | '02' | '04' | '97' | '99';
  Message: string;
}

/**
 * IPN reply (always HTTP 200). VNPay stops retrying on 00 and 02; 01/04/97/99 are retried
 * (up to 10 times, 5 minutes apart).
 */
export function vnpayIpnReply(ack: IpnAck): VnpayIpnReply {
  switch (ack) {
    case 'OK':
      return { RspCode: '00', Message: 'Confirm Success' };
    case 'NOT_FOUND':
      return { RspCode: '01', Message: 'Order not found' };
    case 'ALREADY_PROCESSED':
      return { RspCode: '02', Message: 'Order already confirmed' };
    case 'INVALID_AMOUNT':
      return { RspCode: '04', Message: 'Invalid amount' };
    case 'INVALID_SIGNATURE':
      return { RspCode: '97', Message: 'Invalid signature' };
    case 'RATE_LIMITED':
      // VNPay convention: HTTP 200 with a body code; 99 makes VNPay retry later.
      return { RspCode: '99', Message: 'Too many requests' };
    case 'ERROR':
      return { RspCode: '99', Message: 'Unknown error' };
  }
}

/** IPN / return: paid only when both codes are "00". */
export function isVnpSuccess(responseCode: string | undefined, txnStatus: string | undefined) {
  return responseCode === '00' && txnStatus === '00';
}

/**
 * querydr `vnp_TransactionStatus` -> state. 05/06 (refund in progress / sent to bank) count as
 * refunded; 09 (refund rejected) means the money is still with us, i.e. paid; 04 (reversal: the
 * bank debited but VNPay did not complete) is reversed by VNPay, i.e. failed; 07 (suspected
 * fraud) needs a human.
 */
export function vnpTxnStatusToState(status: string | undefined): ProviderTxnState {
  switch (status) {
    case '00':
    case '09':
      return 'SUCCEEDED';
    case '01':
      return 'PENDING';
    case '02':
    case '04':
      return 'FAILED';
    case '05':
    case '06':
      return 'REFUNDED';
    default:
      return 'UNKNOWN';
  }
}

/**
 * Refund API `vnp_ResponseCode`s that retrying cannot fix: 02 bad TmnCode, 03 bad format,
 * 91 transaction not found, 95 original transaction failed, 97 bad checksum.
 * 94 (a refund for this transaction is already being processed) and 99 are retried; the retry
 * first asks querydr whether the refund went through.
 */
export const VNP_REFUND_FATAL_CODES: ReadonlySet<string> = new Set(['02', '03', '91', '95', '97']);
