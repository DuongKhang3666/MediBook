import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type DemoPaymentOutcome } from '@medibook/shared';
import type Redis from 'ioredis';
import { REDIS } from '../../../../infra/redis/redis.module';
import { PaymentProviderError } from '../../payment-provider.adapter';

/** Gateway-side state of one demo transaction. */
export type DemoTxnStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'REFUNDED';

export interface DemoTxn {
  status: DemoTxnStatus;
  amount: number;
  expiresAt: Date;
  transId: string;
  paidAt: Date | null;
  refundedAmount: number;
}

/**
 * Kept well past the longest booking horizon (BOOKING_OPEN_DAYS = 30): a confirmed visit can be
 * cancelled, and refunded through this state, up to its date. Refreshed on every write.
 */
const TTL_SECONDS = 45 * 24 * 3600;

export const demoTxnKey = (txnRef: string) => `demo:txn:${txnRef}`;

export const OUTCOME_STATUS: Record<DemoPaymentOutcome, DemoTxnStatus> = {
  SUCCESS: 'SUCCEEDED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
};

/** 1 when created; 0 when the txnRef already exists (never overwritten). */
const OPEN_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'status', 'PENDING', 'amount', ARGV[1], 'expiresAt', ARGV[2],
  'transId', ARGV[3], 'refundedAmount', '0')
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 1
`;

/**
 * - OK: the transaction moved PENDING -> target now.
 * - SAME: it already has the target status (a repeated click: the callback is re-sent).
 * - NOT_PAYABLE: the merchant says the payment is no longer payable (not PENDING in the DB).
 * - CONFLICT: it already ended differently. EXPIRED: the pay link died at expiresAt.
 * - MISSING: unknown txnRef.
 */
export type DemoTransition = 'OK' | 'SAME' | 'NOT_PAYABLE' | 'CONFLICT' | 'EXPIRED' | 'MISSING';

const TRANSITION_LUA = `
local s = redis.call('HGET', KEYS[1], 'status')
if not s then return 'MISSING' end
if s == ARGV[1] then return 'SAME' end
if ARGV[3] ~= '1' then return 'NOT_PAYABLE' end
if s ~= 'PENDING' then return 'CONFLICT' end
local exp = tonumber(redis.call('HGET', KEYS[1], 'expiresAt'))
if exp == nil or tonumber(ARGV[2]) > exp then return 'EXPIRED' end
redis.call('HSET', KEYS[1], 'status', ARGV[1])
if ARGV[1] == 'SUCCEEDED' then redis.call('HSET', KEYS[1], 'paidAt', ARGV[2]) end
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 'OK'
`;

/** OK: refunded now · ALREADY: refunded before · NOT_PAID · TOO_MUCH · MISSING. */
export type DemoRefund = 'OK' | 'ALREADY' | 'NOT_PAID' | 'TOO_MUCH' | 'MISSING';

const REFUND_LUA = `
local s = redis.call('HGET', KEYS[1], 'status')
if not s then return 'MISSING' end
if s == 'REFUNDED' then return 'ALREADY' end
if s ~= 'SUCCEEDED' then return 'NOT_PAID' end
local amount = tonumber(redis.call('HGET', KEYS[1], 'amount'))
if tonumber(ARGV[1]) > amount then return 'TOO_MUCH' end
redis.call('HSET', KEYS[1], 'status', 'REFUNDED', 'refundedAmount', ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[2])
return 'OK'
`;

/**
 * The simulated gateway itself: its transaction book lives in Redis (`demo:txn:{txnRef}`).
 * Each change is one Lua script, so concurrent clicks resolve to exactly one outcome, as at a
 * real gateway. Redis errors surface as retryable PaymentProviderError ("gateway unreachable").
 */
@Injectable()
export class DemoGateway {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Opens a PENDING transaction; refuses to overwrite an existing txnRef. */
  async open(txnRef: string, amount: number, expiresAt: Date): Promise<DemoTxn> {
    const txn: DemoTxn = {
      status: 'PENDING',
      amount,
      expiresAt,
      transId: newTransId(),
      paidAt: null,
      refundedAmount: 0,
    };
    const created = await this.call(() =>
      this.redis.eval(
        OPEN_LUA,
        1,
        demoTxnKey(txnRef),
        String(amount),
        String(expiresAt.getTime()),
        txn.transId,
        String(TTL_SECONDS),
      ),
    );
    if (created !== 1)
      throw new PaymentProviderError(`DEMO: txnRef ${txnRef} already exists`, false);
    return txn;
  }

  async get(txnRef: string): Promise<DemoTxn | null> {
    const h = await this.call(() => this.redis.hgetall(demoTxnKey(txnRef)));
    if (!h.status || !h.amount || !h.transId) return null;
    return {
      status: h.status as DemoTxnStatus,
      amount: Number(h.amount),
      expiresAt: new Date(Number(h.expiresAt)),
      transId: h.transId,
      paidAt: h.paidAt ? new Date(Number(h.paidAt)) : null,
      refundedAmount: Number(h.refundedAmount ?? 0),
    };
  }

  /** The user's click on the gateway page. `payable`: the merchant's payment is still PENDING. */
  async transition(
    txnRef: string,
    outcome: DemoPaymentOutcome,
    payable: boolean,
    now: Date,
  ): Promise<DemoTransition> {
    const res = await this.call(() =>
      this.redis.eval(
        TRANSITION_LUA,
        1,
        demoTxnKey(txnRef),
        OUTCOME_STATUS[outcome],
        String(now.getTime()),
        payable ? '1' : '0',
        String(TTL_SECONDS),
      ),
    );
    return res as DemoTransition;
  }

  async refund(txnRef: string, amount: number): Promise<DemoRefund> {
    const res = await this.call(() =>
      this.redis.eval(REFUND_LUA, 1, demoTxnKey(txnRef), String(amount), String(TTL_SECONDS)),
    );
    return res as DemoRefund;
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof PaymentProviderError) throw err;
      throw new PaymentProviderError(`DEMO gateway unavailable: ${(err as Error).message}`);
    }
  }
}

/** Numeric, 16 digits, like a real gateway transaction number. */
function newTransId(): string {
  return `${Date.now()}${String(randomInt(0, 1000)).padStart(3, '0')}`;
}
