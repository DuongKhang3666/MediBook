import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O: read over the phone by support
const RANDOM_LENGTH = 14;

/**
 * Merchant transaction reference, a fresh one per POST /payments (SYSTEM_DESIGN 8.5.5):
 * `MB` + base36 epoch ms + 14 random symbols (~71 bits), e.g. `MBMJ3K2Q1A7XK2P9QZ4RT8C3VB`.
 * Alphanumeric and 26 chars: fits VNPay vnp_TxnRef (Alphanumeric[1,100], unique per day), MoMo
 * orderId and Stripe metadata. Uniqueness is enforced by `Payment.txnRef @unique`.
 */
export function newTxnRef(now: Date = new Date()): string {
  const bytes = randomBytes(RANDOM_LENGTH);
  let rand = '';
  for (const b of bytes) rand += ALPHABET[b % ALPHABET.length];
  return `MB${now.getTime().toString(36).toUpperCase()}${rand}`;
}
