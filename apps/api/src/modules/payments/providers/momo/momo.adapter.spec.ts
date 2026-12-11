import { type Payment, PaymentProvider, PaymentStatus } from '@prisma/client';
import { type HttpFetch } from '../../http-fetch';
import { PaymentProviderError } from '../../payment-provider.adapter';
import { PaymentProvidersRegistry } from '../../payment-providers.registry';
import { type DemoGateway } from '../demo/demo-gateway';
import { DemoAdapter } from '../demo/demo.adapter';
import { StripeAdapter } from '../stripe/stripe.adapter';
import { VnpayAdapter } from '../vnpay/vnpay.adapter';
import { momoCallbackOutcome, momoIpnReply, momoQueryState } from './momo-codes';
import { MOMO_SIGNATURE_FIELDS, signMomo } from './momo-signing';
import { MomoAdapter, momoExpireMinutes, momoRefundOrderId } from './momo.adapter';
import { type MomoConfig } from './momo.config';

const CONFIG: MomoConfig = {
  partnerCode: 'MOMOTEST0001',
  accessKey: 'TESTACCESSKEY01',
  secretKey: 'E2E-MOMO-SECRET-KEY-0123456789abcdef',
  endpoint: 'https://test-payment.momo.vn',
  redirectUrl: 'http://localhost:3000/booking/result',
  ipnUrl: 'https://api.example.test/api/v1/payments/momo/ipn',
};

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay1',
    appointmentId: 'appt1',
    provider: PaymentProvider.MOMO,
    status: PaymentStatus.PENDING,
    amount: 250_000,
    currency: 'VND',
    txnRef: 'MBTEST0001',
    providerTxnId: null,
    payUrl: null,
    expiresAt: new Date(Date.now() + 9.5 * 60_000),
    paidAt: null,
    refundedAmount: 0,
    failureReason: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function ipnBody(overrides: Record<string, string | number> = {}, secret = CONFIG.secretKey) {
  const body: Record<string, string | number> = {
    partnerCode: CONFIG.partnerCode,
    orderId: 'MBTEST0001',
    requestId: 'req-0001',
    amount: 250000,
    orderInfo: 'Thanh toán lịch khám MBABC12345',
    orderType: 'momo_wallet',
    transId: 4088878653,
    resultCode: 0,
    message: 'Thành công.',
    payType: 'qr',
    responseTime: 1765440312000,
    extraData: '',
    ...overrides,
  };
  body.signature = signMomo(
    secret,
    { ...body, accessKey: CONFIG.accessKey },
    MOMO_SIGNATURE_FIELDS.callback,
  );
  return body;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('MomoAdapter', () => {
  const fetchMock = jest.fn<ReturnType<HttpFetch>, Parameters<HttpFetch>>();
  const adapter = new MomoAdapter(CONFIG, fetchMock as unknown as HttpFetch);
  const sentBody = (i = 0) =>
    JSON.parse(String(fetchMock.mock.calls[i]![1]!.body)) as Record<string, unknown>;

  beforeEach(() => fetchMock.mockReset());

  describe('createPayment', () => {
    it('POSTs a signed captureWallet request and returns payUrl', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          partnerCode: CONFIG.partnerCode,
          orderId: 'MBTEST0001',
          requestId: 'x',
          amount: 250000,
          resultCode: 0,
          payUrl: 'https://test-payment.momo.vn/v2/gateway/pay?t=abc',
        }),
      );
      const p = payment();
      const res = await adapter.createPayment({
        payment: p,
        appointment: { id: 'appt1', code: 'MBABC12345' },
        clientIp: '127.0.0.1',
        expiresAt: p.expiresAt,
      });
      expect(res).toEqual({
        payUrl: 'https://test-payment.momo.vn/v2/gateway/pay?t=abc',
        clientSecret: null,
        providerTxnId: null,
      });
      expect(fetchMock.mock.calls[0]![0]).toBe(
        'https://test-payment.momo.vn/v2/gateway/api/create',
      );
      const body = sentBody();
      expect(body).toMatchObject({
        partnerCode: CONFIG.partnerCode,
        requestType: 'captureWallet',
        orderId: 'MBTEST0001',
        amount: 250000,
        ipnUrl: CONFIG.ipnUrl,
        redirectUrl: CONFIG.redirectUrl,
        autoCapture: true,
        orderExpireTime: 9,
      });
      expect(body).not.toHaveProperty('accessKey');
      expect(body.signature).toBe(
        signMomo(
          CONFIG.secretKey,
          { ...(body as Record<string, string>), accessKey: CONFIG.accessKey },
          MOMO_SIGNATURE_FIELDS.create,
        ),
      );
    });

    it('throws a provider error when MoMo refuses or is unreachable', async () => {
      const input = {
        payment: payment(),
        appointment: { id: 'a', code: 'MB1' },
        clientIp: '127.0.0.1',
        expiresAt: new Date(Date.now() + 600_000),
      };
      fetchMock.mockResolvedValueOnce(jsonResponse({ resultCode: 22, message: 'x' }, 400));
      await expect(adapter.createPayment(input)).rejects.toBeInstanceOf(PaymentProviderError);
      fetchMock.mockRejectedValueOnce(new Error('timeout'));
      await expect(adapter.createPayment(input)).rejects.toBeInstanceOf(PaymentProviderError);
    });
  });

  describe('verifyCallback', () => {
    it('accepts a signed IPN body', () => {
      const result = adapter.verifyCallback({ body: ipnBody() });
      expect(result.valid).toBe(true);
      if (!result.valid) return;
      expect(result.callback).toMatchObject({
        eventKey: 'MBTEST0001:4088878653:0',
        txnRef: 'MBTEST0001',
        amount: 250_000,
        outcome: 'SUCCEEDED',
        providerTxnId: '4088878653',
        resultCode: '0',
      });
      expect(result.callback.paidAt?.getTime()).toBe(1765440312000);
      expect(result.callback.payload).not.toHaveProperty('signature');
    });

    it('accepts the same params as a redirect query string', () => {
      const body = ipnBody();
      const query = new URLSearchParams(
        Object.entries(body).map(([k, v]): [string, string] => [k, String(v)]),
      ).toString();
      const result = adapter.verifyCallback({ query: `${query}&utm=x` });
      expect(result.valid && result.callback.outcome).toBe('SUCCEEDED');
      const dup = adapter.verifyCallback({ query: `${query}&orderId=MBOTHER` });
      expect(dup).toMatchObject({ valid: false, reason: 'DUPLICATE_PARAM' });
    });

    it('maps failure and in-progress codes', () => {
      const failed = adapter.verifyCallback({ body: ipnBody({ resultCode: 1006, transId: 0 }) });
      expect(failed.valid && failed.callback).toMatchObject({
        outcome: 'FAILED',
        resultCode: '1006',
        providerTxnId: null,
      });
      const pending = adapter.verifyCallback({ body: ipnBody({ resultCode: 9000 }) });
      expect(pending.valid && pending.callback.outcome).toBe('PENDING');
    });

    it('rejects bad signatures, tampering, foreign partner codes and junk bodies', () => {
      expect(adapter.verifyCallback({ body: ipnBody({}, 'other-secret') })).toMatchObject({
        valid: false,
        reason: 'BAD_SIGNATURE',
      });
      expect(adapter.verifyCallback({ body: { ...ipnBody(), amount: 1000 } })).toMatchObject({
        valid: false,
        reason: 'BAD_SIGNATURE',
      });
      expect(
        adapter.verifyCallback({ body: ipnBody({ partnerCode: 'MOMOOTHER001' }) }),
      ).toMatchObject({ valid: false, reason: 'PARTNER_CODE_MISMATCH' });
      expect(adapter.verifyCallback({ body: 'x' })).toMatchObject({ valid: false });
      expect(adapter.verifyCallback({ body: { ...ipnBody(), amount: [1] } })).toMatchObject({
        valid: false,
      });
    });
  });

  describe('queryTransaction', () => {
    it('signs the query and maps a paid order', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          partnerCode: CONFIG.partnerCode,
          orderId: 'MBTEST0001',
          amount: 250000,
          transId: 4088878653,
          resultCode: 0,
          responseTime: 1765440312000,
          refundTrans: [],
        }),
      );
      const status = await adapter.queryTransaction(payment());
      expect(status).toMatchObject({
        state: 'SUCCEEDED',
        amount: 250_000,
        providerTxnId: '4088878653',
      });
      expect(fetchMock.mock.calls[0]![0]).toBe('https://test-payment.momo.vn/v2/gateway/api/query');
      const body = sentBody();
      expect(body.signature).toBe(
        signMomo(
          CONFIG.secretKey,
          { ...(body as Record<string, string>), accessKey: CONFIG.accessKey },
          MOMO_SIGNATURE_FIELDS.query,
        ),
      );
    });

    it('maps refunds, not-found, failures and request errors', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ orderId: 'MBTEST0001', resultCode: 0, refundTrans: [{ resultCode: 0 }] }),
      );
      expect((await adapter.queryTransaction(payment())).state).toBe('REFUNDED');
      fetchMock.mockResolvedValueOnce(jsonResponse({ orderId: 'MBTEST0001', resultCode: 42 }));
      expect((await adapter.queryTransaction(payment())).state).toBe('NOT_FOUND');
      fetchMock.mockResolvedValueOnce(jsonResponse({ orderId: 'MBTEST0001', resultCode: 1006 }));
      expect((await adapter.queryTransaction(payment())).state).toBe('FAILED');
      fetchMock.mockResolvedValueOnce(jsonResponse({ orderId: 'MBTEST0001', resultCode: 99 }));
      expect((await adapter.queryTransaction(payment())).state).toBe('UNKNOWN');
      fetchMock.mockResolvedValueOnce(jsonResponse({ orderId: 'MBOTHER', resultCode: 0 }));
      await expect(adapter.queryTransaction(payment())).rejects.toBeInstanceOf(
        PaymentProviderError,
      );
    });
  });

  describe('refund', () => {
    it('refunds by transId with a deterministic refund orderId', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ orderId: 'MBTEST0001-RF', resultCode: 0, transId: 4099999999 }),
      );
      const result = await adapter.refund(
        payment({ providerTxnId: '4088878653' }),
        250_000,
        'SLOT_CONFLICT',
      );
      expect(result).toEqual({
        ok: true,
        retryable: false,
        providerRefundId: '4099999999',
        resultCode: '0',
      });
      const body = sentBody();
      expect(fetchMock.mock.calls[0]![0]).toBe(
        'https://test-payment.momo.vn/v2/gateway/api/refund',
      );
      expect(body).toMatchObject({
        orderId: momoRefundOrderId('MBTEST0001'),
        amount: 250000,
        transId: 4088878653,
      });
      expect(body.signature).toBe(
        signMomo(
          CONFIG.secretKey,
          {
            ...(body as Record<string, string>),
            transId: '4088878653',
            accessKey: CONFIG.accessKey,
          },
          MOMO_SIGNATURE_FIELDS.refund,
        ),
      );
    });

    it('classifies refund failures', async () => {
      const p = payment({ providerTxnId: '4088878653' });
      fetchMock.mockResolvedValueOnce(jsonResponse({ resultCode: 1080 }));
      expect(await adapter.refund(p, 250_000, 'X')).toMatchObject({ ok: false, retryable: false });
      fetchMock.mockResolvedValueOnce(jsonResponse({ resultCode: 43 }));
      expect(await adapter.refund(p, 250_000, 'X')).toMatchObject({ ok: false, retryable: true });
    });

    it('looks the transId up when it is missing, and gives up without one', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ orderId: 'MBTEST0001', resultCode: 1006 }));
      await expect(adapter.refund(payment(), 250_000, 'X')).rejects.toMatchObject({
        retryable: false,
      });
    });
  });
});

describe('MoMo helpers', () => {
  it('orderExpireTime: whole minutes left, rounded down, at least 1', () => {
    const now = new Date('2026-12-11T08:00:00Z');
    expect(momoExpireMinutes(new Date('2026-12-11T08:10:00Z'), now)).toBe(10);
    expect(momoExpireMinutes(new Date('2026-12-11T08:09:59Z'), now)).toBe(9);
    expect(momoExpireMinutes(new Date('2026-12-11T08:00:40Z'), now)).toBe(1);
    expect(momoExpireMinutes(new Date('2026-12-11T07:59:00Z'), now)).toBe(1);
  });

  it('maps result codes', () => {
    expect(momoCallbackOutcome(0)).toBe('SUCCEEDED');
    for (const code of [1000, 7000, 7002, 8000, 9000]) {
      expect(momoCallbackOutcome(code)).toBe('PENDING');
    }
    for (const code of [1001, 1003, 1005, 1006, 1017, 4001]) {
      expect(momoCallbackOutcome(code)).toBe('FAILED');
    }
    expect(momoQueryState(42)).toBe('NOT_FOUND');
    expect(momoQueryState(10)).toBe('UNKNOWN');
  });

  it('maps acks to IPN HTTP replies', () => {
    expect(momoIpnReply('OK')).toEqual({ status: 204 });
    expect(momoIpnReply('ALREADY_PROCESSED')).toEqual({ status: 204 });
    expect(momoIpnReply('INVALID_SIGNATURE')).toMatchObject({ status: 400 });
    expect(momoIpnReply('INVALID_AMOUNT')).toMatchObject({ status: 400 });
    expect(momoIpnReply('NOT_FOUND')).toMatchObject({ status: 404 });
    expect(momoIpnReply('ERROR')).toMatchObject({ status: 500 });
  });

  it('lists MoMo only when configured', () => {
    const fetchStub = jest.fn() as unknown as HttpFetch;
    const vnpayOff = new VnpayAdapter(null, fetchStub);
    const stripeOff = new StripeAdapter(null, null);
    const demoOff = new DemoAdapter(null, {} as DemoGateway);
    expect(
      new PaymentProvidersRegistry(
        vnpayOff,
        new MomoAdapter(CONFIG, fetchStub),
        stripeOff,
        demoOff,
      ).available(),
    ).toEqual(['MOMO']);
    expect(
      new PaymentProvidersRegistry(
        vnpayOff,
        new MomoAdapter(null, fetchStub),
        stripeOff,
        demoOff,
      ).available(),
    ).toEqual([]);
  });
});
