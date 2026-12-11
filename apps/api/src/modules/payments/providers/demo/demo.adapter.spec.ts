import { type Payment, PaymentProvider, PaymentStatus } from '@prisma/client';
import { type DemoGateway, type DemoTxn } from './demo-gateway';
import {
  callbackSignData,
  payLinkSignData,
  signCallback,
  signPayLink,
  verifyCallbackSignature,
  normalizeCallbackBody,
  verifyPayLink,
} from './demo-signing';
import { DemoAdapter } from './demo.adapter';
import { type DemoConfig } from './demo.config';

const SECRET = 'DEMO-UNIT-SECRET-0123456789abcdefABCDEF';
const CONFIG: DemoConfig = { secret: SECRET, appUrl: 'http://localhost:3000' };
const EXPIRES = new Date(1765440600000);

// Fixed vectors, computed independently with node:crypto HMAC-SHA256 over the strings below.
const PAY_RAW = 'DEMO-PAY|MBTEST0001DEMO|250000|1765440600000';
const PAY_SIG = '9f17ca85103d48824f3f9e5d8f3ea23abe34ac4d75686b29139c3348990b29f5';
const CB = {
  txnRef: 'MBTEST0001DEMO',
  amount: '250000',
  outcome: 'SUCCESS' as const,
  transId: '1765440312000123',
  paidAt: '1765440312000',
};
const CB_RAW = 'DEMO-CB|MBTEST0001DEMO|250000|SUCCESS|1765440312000123|1765440312000';
const CB_SIG = 'fd803cc4f6c7d3fcc733d9cab0bdf3e50a09ec69581dfe92f208ad82447bfbb6';

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay_1',
    appointmentId: 'appt_1',
    provider: PaymentProvider.DEMO,
    status: PaymentStatus.PENDING,
    amount: 250_000,
    currency: 'VND',
    txnRef: 'MBTEST0001DEMO',
    providerTxnId: null,
    payUrl: null,
    paidAt: null,
    expiresAt: EXPIRES,
    refundedAmount: 0,
    failureReason: null,
    createdAt: new Date(1765440000000),
    updatedAt: new Date(1765440000000),
    ...overrides,
  } as Payment;
}

function fakeGateway(txn: DemoTxn | null = null) {
  const gw = {
    open: jest.fn().mockResolvedValue(txn),
    get: jest.fn().mockResolvedValue(txn),
    transition: jest.fn(),
    refund: jest.fn(),
  };
  return { gw, gateway: gw as unknown as DemoGateway };
}

describe('DEMO signing', () => {
  it('pay link: canonical string and HMAC-SHA256 (fixed vector)', () => {
    expect(payLinkSignData('MBTEST0001DEMO', 250_000, EXPIRES)).toBe(PAY_RAW);
    expect(signPayLink(SECRET, 'MBTEST0001DEMO', 250_000, EXPIRES)).toBe(PAY_SIG);
    const link = { txnRef: 'MBTEST0001DEMO', amount: 250_000, expiresAt: EXPIRES };
    expect(verifyPayLink(SECRET, link, PAY_SIG)).toBe(true);
    expect(verifyPayLink(SECRET, link, PAY_SIG.toUpperCase())).toBe(true);
  });

  it('pay link: tampered amount / expiry / txnRef, wrong secret or malformed sig fail', () => {
    const link = { txnRef: 'MBTEST0001DEMO', amount: 250_000, expiresAt: EXPIRES };
    expect(verifyPayLink(SECRET, { ...link, amount: 1_000 }, PAY_SIG)).toBe(false);
    expect(
      verifyPayLink(SECRET, { ...link, expiresAt: new Date(EXPIRES.getTime() + 1) }, PAY_SIG),
    ).toBe(false);
    expect(verifyPayLink(SECRET, { ...link, txnRef: 'MBTEST0002DEMO' }, PAY_SIG)).toBe(false);
    expect(verifyPayLink(`${SECRET}x`, link, PAY_SIG)).toBe(false);
    expect(verifyPayLink(SECRET, link, PAY_SIG.slice(0, 63))).toBe(false);
    expect(verifyPayLink(SECRET, link, '')).toBe(false);
  });

  it('callback: canonical string and HMAC-SHA256 (fixed vector)', () => {
    expect(callbackSignData(CB)).toBe(CB_RAW);
    expect(signCallback(SECRET, CB).signature).toBe(CB_SIG);
  });

  it('a pay-link signature is never a valid callback signature (domain separation)', () => {
    const forged = normalizeCallbackBody({ ...CB, signature: PAY_SIG });
    expect(verifyCallbackSignature(SECRET, forged)).toBe(false);
  });
});

describe('DemoAdapter', () => {
  it('is configured only with a config', () => {
    expect(new DemoAdapter(CONFIG, fakeGateway().gateway).isConfigured()).toBe(true);
    expect(new DemoAdapter(null, fakeGateway().gateway).isConfigured()).toBe(false);
  });

  it('createPayment opens the gateway transaction and returns a signed /demo-gateway link', async () => {
    const { gw, gateway } = fakeGateway();
    const res = await new DemoAdapter(CONFIG, gateway).createPayment({
      payment: payment(),
      appointment: { id: 'appt_1', code: 'MBABC' },
      clientIp: '127.0.0.1',
      expiresAt: EXPIRES,
    });
    expect(gw.open).toHaveBeenCalledWith('MBTEST0001DEMO', 250_000, EXPIRES);
    expect(res.clientSecret).toBeNull();
    const url = new URL(res.payUrl!);
    expect(url.origin + url.pathname).toBe('http://localhost:3000/demo-gateway');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      txnRef: 'MBTEST0001DEMO',
      amount: '250000',
      expiresAt: EXPIRES.toISOString(),
      sig: PAY_SIG,
    });
  });

  describe('verifyCallback', () => {
    const adapter = new DemoAdapter(CONFIG, fakeGateway().gateway);

    it('valid SUCCESS -> SUCCEEDED with eventKey txnRef:outcome; signature not in the payload', () => {
      const v = adapter.verifyCallback({ body: { ...CB, signature: CB_SIG } });
      expect(v).toEqual({
        valid: true,
        callback: {
          eventKey: 'MBTEST0001DEMO:SUCCESS',
          txnRef: 'MBTEST0001DEMO',
          amount: 250_000,
          outcome: 'SUCCEEDED',
          providerTxnId: '1765440312000123',
          paidAt: new Date(1765440312000),
          resultCode: 'SUCCESS',
          payload: CB,
        },
      });
    });

    it('FAILED and CANCELLED -> FAILED, no transaction id or paidAt', () => {
      for (const outcome of ['FAILED', 'CANCELLED'] as const) {
        const body = signCallback(SECRET, { ...CB, outcome, paidAt: '' });
        const v = adapter.verifyCallback({ body });
        expect(v.valid).toBe(true);
        if (!v.valid) return;
        expect(v.callback).toMatchObject({
          eventKey: `MBTEST0001DEMO:${outcome}`,
          outcome: 'FAILED',
          resultCode: outcome,
          providerTxnId: null,
          paidAt: null,
        });
      }
    });

    it('tampered fields are rejected before anything else is read', () => {
      for (const tampered of [
        { amount: '1000' },
        { outcome: 'FAILED' },
        { txnRef: 'MBOTHER' },
        { transId: '1' },
        { paidAt: '1' },
      ]) {
        const v = adapter.verifyCallback({ body: { ...CB, ...tampered, signature: CB_SIG } });
        expect(v).toMatchObject({ valid: false, reason: 'BAD_SIGNATURE' });
        expect(JSON.stringify(v)).not.toContain(CB_SIG);
      }
    });

    it('wrong secret, missing signature, non-object or numeric fields are rejected', () => {
      const wrong = signCallback('ANOTHER-SECRET-0123456789abcdefABCDEF', CB);
      expect(adapter.verifyCallback({ body: wrong })).toMatchObject({ valid: false });
      expect(adapter.verifyCallback({ body: CB })).toMatchObject({ valid: false });
      expect(adapter.verifyCallback({ body: 'x' })).toMatchObject({ valid: false });
      expect(adapter.verifyCallback({})).toMatchObject({ valid: false });
      expect(
        adapter.verifyCallback({ body: { ...CB, amount: 250000, signature: CB_SIG } }),
      ).toMatchObject({ valid: false, reason: 'BAD_SIGNATURE' });
    });

    it('signed but malformed values are rejected', () => {
      const badOutcome = signCallback(SECRET, { ...CB, outcome: 'PAID' as never });
      expect(adapter.verifyCallback({ body: badOutcome })).toMatchObject({ reason: 'BAD_OUTCOME' });
      const badRef = signCallback(SECRET, { ...CB, txnRef: 'MB 1' });
      expect(adapter.verifyCallback({ body: badRef })).toMatchObject({ reason: 'BAD_TXN_REF' });
      const badAmount = signCallback(SECRET, { ...CB, amount: '25.5' });
      const v = adapter.verifyCallback({ body: badAmount });
      expect(v.valid && v.callback.amount).toBeNull();
    });
  });

  describe('queryTransaction / refund', () => {
    const txn: DemoTxn = {
      status: 'SUCCEEDED',
      amount: 250_000,
      expiresAt: EXPIRES,
      transId: '1765440312000123',
      paidAt: new Date(1765440312000),
      refundedAmount: 0,
    };

    it('maps the gateway state', async () => {
      const cases: [DemoTxn | null, string][] = [
        [null, 'NOT_FOUND'],
        [{ ...txn, status: 'PENDING', paidAt: null }, 'PENDING'],
        [txn, 'SUCCEEDED'],
        [{ ...txn, status: 'FAILED' }, 'FAILED'],
        [{ ...txn, status: 'CANCELLED' }, 'FAILED'],
        [{ ...txn, status: 'REFUNDED' }, 'REFUNDED'],
        [{ ...txn, status: 'WEIRD' as never }, 'UNKNOWN'],
      ];
      for (const [state, expected] of cases) {
        const adapter = new DemoAdapter(CONFIG, fakeGateway(state).gateway);
        expect((await adapter.queryTransaction(payment())).state).toBe(expected);
      }
      const ok = await new DemoAdapter(CONFIG, fakeGateway(txn).gateway).queryTransaction(
        payment(),
      );
      expect(ok).toMatchObject({ amount: 250_000, providerTxnId: txn.transId, paidAt: txn.paidAt });
    });

    it('refund: OK and ALREADY are success; anything else is final', async () => {
      const { gw, gateway } = fakeGateway(txn);
      const adapter = new DemoAdapter(CONFIG, gateway);
      gw.refund.mockResolvedValueOnce('OK').mockResolvedValueOnce('ALREADY');
      expect(await adapter.refund(payment(), 250_000, 'X')).toMatchObject({ ok: true });
      expect(await adapter.refund(payment(), 250_000, 'X')).toMatchObject({ ok: true });
      for (const code of ['NOT_PAID', 'TOO_MUCH', 'MISSING']) {
        gw.refund.mockResolvedValueOnce(code);
        expect(await adapter.refund(payment(), 250_000, 'X')).toEqual({
          ok: false,
          retryable: false,
          providerRefundId: null,
          resultCode: code,
        });
      }
      expect(gw.refund).toHaveBeenCalledWith('MBTEST0001DEMO', 250_000);
    });

    it('throws a non-retryable error when DEMO is disabled', async () => {
      const adapter = new DemoAdapter(null, fakeGateway(txn).gateway);
      await expect(adapter.queryTransaction(payment())).rejects.toMatchObject({
        retryable: false,
      });
    });
  });
});
