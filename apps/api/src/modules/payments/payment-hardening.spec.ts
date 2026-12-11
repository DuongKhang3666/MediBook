import { type Queue } from 'bullmq';
import {
  PaymentJobsProducer,
  REFUND_JOB_OPTIONS,
  UNRECOVERABLE_PREFIX,
} from './payment-jobs.producer';
import { invalidAuditPayload } from './payment-webhooks.service';
import { momoIpnReply } from './providers/momo/momo-codes';
import { vnpayIpnReply } from './providers/vnpay/vnpay-codes';

describe('invalid-signature audit payload', () => {
  it('keeps only whitelisted VNPay fields, truncated, plus the caller IP', () => {
    const out = invalidAuditPayload(
      'VNPAY',
      {
        vnp_TxnRef: 'MB1',
        vnp_Amount: '1'.repeat(500),
        vnp_TmnCode: 'TMN',
        vnp_OrderInfo: 'attacker text',
        junk: 'x',
      },
      '203.0.113.5',
    );
    expect(out).toEqual({
      vnp_TxnRef: 'MB1',
      vnp_Amount: '1'.repeat(100),
      vnp_TmnCode: 'TMN',
      ip: '203.0.113.5',
    });
  });

  it('MoMo: orderId/amount/resultCode/partnerCode only; Stripe: no body at all', () => {
    expect(
      invalidAuditPayload('MOMO', { orderId: 'MB1', signature: 'abc', extraData: 'x' }, undefined),
    ).toEqual({ orderId: 'MB1', ip: 'unknown' });
    expect(Object.keys(invalidAuditPayload('STRIPE', { id: 'evt' }, '::1')).sort()).toEqual([
      'ip',
      'note',
    ]);
  });
});

describe('rate-limited callback replies', () => {
  it('VNPay answers HTTP 200 RspCode 99; MoMo 429', () => {
    expect(vnpayIpnReply('RATE_LIMITED')).toMatchObject({ RspCode: '99' });
    expect(momoIpnReply('RATE_LIMITED')).toMatchObject({ status: 429 });
  });
});

describe('PaymentJobsProducer.requeueRefund', () => {
  const data = { paymentId: 'pay_1', amount: 1000, reason: 'SLOT_CONFLICT' };

  function setup(job: Record<string, unknown> | undefined) {
    const queue = { getJob: jest.fn().mockResolvedValue(job), add: jest.fn() };
    return { queue, producer: new PaymentJobsProducer(queue as unknown as Queue) };
  }
  const job = (state: string, failedReason?: string) => ({
    getState: jest.fn().mockResolvedValue(state),
    failedReason,
    retry: jest.fn(),
    remove: jest.fn(),
  });

  it('adds a missing job with refund options (10 attempts, exponential 60s)', async () => {
    const { queue, producer } = setup(undefined);
    await expect(producer.requeueRefund(data)).resolves.toBe('ADDED');
    expect(queue.add).toHaveBeenCalledWith(
      'process-refund',
      data,
      expect.objectContaining({ ...REFUND_JOB_OPTIONS, jobId: 'refund-pay_1' }),
    );
    expect(REFUND_JOB_OPTIONS).toEqual({
      attempts: 10,
      backoff: { type: 'exponential', delay: 60_000 },
    });
  });

  it('retries a job whose attempts ran out on retryable errors, with fresh attempts', async () => {
    const failed = job('failed', 'Stripe refund failed: StripeConnectionError');
    const { queue, producer } = setup(failed);
    await expect(producer.requeueRefund(data)).resolves.toBe('RETRIED');
    expect(failed.retry).toHaveBeenCalledWith('failed', {
      resetAttemptsMade: true,
      resetAttemptsStarted: true,
    });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('leaves an unrecoverable failure for the admin', async () => {
    const failed = job('failed', `${UNRECOVERABLE_PREFIX}rejected: code 94`);
    const { queue, producer } = setup(failed);
    await expect(producer.requeueRefund(data)).resolves.toBe('UNRECOVERABLE');
    expect(failed.retry).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('does nothing while the job is waiting/delayed/active; replaces a completed one', async () => {
    for (const state of ['waiting', 'delayed', 'active']) {
      const { queue, producer } = setup(job(state));
      await expect(producer.requeueRefund(data)).resolves.toBe('IN_QUEUE');
      expect(queue.add).not.toHaveBeenCalled();
    }
    const completed = job('completed');
    const { queue, producer } = setup(completed);
    await expect(producer.requeueRefund(data)).resolves.toBe('ADDED');
    expect(completed.remove).toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalled();
  });
});
