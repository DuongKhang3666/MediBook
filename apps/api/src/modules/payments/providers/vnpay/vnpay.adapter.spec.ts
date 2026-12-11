import { type Payment, PaymentProvider, PaymentStatus } from '@prisma/client';
import { type HttpFetch } from '../../http-fetch';
import { PaymentProviderError } from '../../payment-provider.adapter';
import { vnpayIpnReply, vnpTxnStatusToState } from './vnpay-codes';
import { buildSignData, hmacSha512, PIPE_ORDER, pipeFields, signPipeData } from './vnpay-signing';
import { normalizeIp, sanitizeOrderInfo, VnpayAdapter } from './vnpay.adapter';
import { type VnpayConfig } from './vnpay.config';

const CONFIG: VnpayConfig = {
  tmnCode: 'TESTTMN1',
  hashSecret: 'TESTSECRETKEY0123456789ABCDEFGHIJ',
  paymentUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  apiUrl: 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction',
  returnUrl: 'http://localhost:3000/booking/result',
};

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'pay1',
    appointmentId: 'appt1',
    provider: PaymentProvider.VNPAY,
    status: PaymentStatus.PENDING,
    amount: 300_000,
    currency: 'VND',
    txnRef: 'MBTEST0001',
    providerTxnId: null,
    payUrl: null,
    expiresAt: new Date('2026-12-11T08:10:00.000Z'),
    paidAt: null,
    refundedAmount: 0,
    failureReason: null,
    createdAt: new Date('2026-12-11T08:00:00.123Z'),
    updatedAt: new Date('2026-12-11T08:00:00.123Z'),
    ...overrides,
  };
}

/** A signed IPN/return query string as VNPay would send it. */
function signedQuery(params: Record<string, string>, secret = CONFIG.hashSecret): string {
  const data = buildSignData(params);
  return `${data}&vnp_SecureHashType=HmacSHA512&vnp_SecureHash=${hmacSha512(secret, data)}`;
}

const IPN_SUCCESS = {
  vnp_Amount: '30000000',
  vnp_BankCode: 'NCB',
  vnp_BankTranNo: 'VNP14000001',
  vnp_CardType: 'ATM',
  vnp_OrderInfo: 'Thanh toan lich kham MBABC12345',
  vnp_PayDate: '20261211150512',
  vnp_ResponseCode: '00',
  vnp_TmnCode: 'TESTTMN1',
  vnp_TransactionNo: '14000001',
  vnp_TransactionStatus: '00',
  vnp_TxnRef: 'MBTEST0001',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('VnpayAdapter', () => {
  const fetchMock = jest.fn<ReturnType<HttpFetch>, Parameters<HttpFetch>>();
  const adapter = new VnpayAdapter(CONFIG, fetchMock as unknown as HttpFetch);

  beforeEach(() => fetchMock.mockReset());

  describe('createPayment', () => {
    it('builds a signed 2.1.0 URL: amount x100, GMT+7 create/expire dates, sanitized info', async () => {
      const res = await adapter.createPayment({
        payment: payment(),
        appointment: { id: 'appt1', code: 'MBABC12345' },
        clientIp: '::ffff:10.0.0.5',
        expiresAt: new Date('2026-12-11T08:10:00.000Z'),
      });
      const url = new URL(res.payUrl!);
      expect(`${url.origin}${url.pathname}`).toBe(CONFIG.paymentUrl);
      const q = url.searchParams;
      expect(q.get('vnp_Version')).toBe('2.1.0');
      expect(q.get('vnp_Command')).toBe('pay');
      expect(q.get('vnp_TmnCode')).toBe('TESTTMN1');
      expect(q.get('vnp_Amount')).toBe('30000000');
      expect(q.get('vnp_CurrCode')).toBe('VND');
      expect(q.get('vnp_TxnRef')).toBe('MBTEST0001');
      expect(q.get('vnp_OrderInfo')).toBe('Thanh toan lich kham MBABC12345');
      expect(q.get('vnp_IpAddr')).toBe('10.0.0.5');
      expect(q.get('vnp_CreateDate')).toBe('20261211150000');
      expect(q.get('vnp_ExpireDate')).toBe('20261211151000');
      expect(q.get('vnp_ReturnUrl')).toBe(CONFIG.returnUrl);
      // The signature over the URL verifies (no result codes yet, so it reads as unpaid).
      const verified = adapter.verifyCallback({ query: url.search.slice(1) });
      expect(verified.valid && verified.callback.outcome).toBe('FAILED');
      expect(res.clientSecret).toBeNull();
    });
  });

  describe('verifyCallback', () => {
    it('accepts a signed success IPN', () => {
      const result = adapter.verifyCallback({ query: signedQuery(IPN_SUCCESS) });
      expect(result.valid).toBe(true);
      if (!result.valid) return;
      expect(result.callback).toEqual({
        eventKey: 'MBTEST0001:14000001:00:00',
        txnRef: 'MBTEST0001',
        amount: 300_000,
        outcome: 'SUCCEEDED',
        providerTxnId: '14000001',
        paidAt: new Date('2026-12-11T08:05:12.000Z'),
        resultCode: '00/00',
        payload: expect.not.objectContaining({ vnp_SecureHash: expect.anything() }) as unknown,
      });
      expect(result.callback.payload).not.toHaveProperty('vnp_SecureHashType');
    });

    it('maps any other code pair to FAILED', () => {
      const result = adapter.verifyCallback({
        query: signedQuery({ ...IPN_SUCCESS, vnp_ResponseCode: '24', vnp_TransactionStatus: '02' }),
      });
      expect(result.valid && result.callback.outcome).toBe('FAILED');
      expect(result.valid && result.callback.resultCode).toBe('24/02');
    });

    it('rejects a wrong signature, a tampered amount and a foreign TmnCode', () => {
      const bad = adapter.verifyCallback({ query: signedQuery(IPN_SUCCESS, 'other-secret') });
      expect(bad).toMatchObject({ valid: false, reason: 'BAD_SIGNATURE' });
      if (!bad.valid) expect(bad.payload).not.toHaveProperty('vnp_SecureHash');

      const tampered = signedQuery(IPN_SUCCESS).replace('vnp_Amount=30000000', 'vnp_Amount=100');
      expect(adapter.verifyCallback({ query: tampered })).toMatchObject({ valid: false });

      const foreign = adapter.verifyCallback({
        query: signedQuery({ ...IPN_SUCCESS, vnp_TmnCode: 'OTHER001' }),
      });
      expect(foreign).toMatchObject({ valid: false, reason: 'TMN_CODE_MISMATCH' });
    });

    it('reports a non-integer VND amount as null (amount mismatch downstream)', () => {
      const result = adapter.verifyCallback({
        query: signedQuery({ ...IPN_SUCCESS, vnp_Amount: '30000050' }),
      });
      expect(result.valid && result.callback.amount).toBeNull();
    });
  });

  describe('queryTransaction (querydr)', () => {
    function signedQueryResponse(fields: Record<string, string>) {
      return {
        ...fields,
        vnp_SecureHash: signPipeData(
          CONFIG.hashSecret,
          pipeFields(fields, PIPE_ORDER.queryResponse),
        ),
      };
    }

    it('signs the request and maps a signed "00/00" answer to SUCCEEDED', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(
          signedQueryResponse({
            vnp_ResponseId: 'R1',
            vnp_Command: 'querydr',
            vnp_ResponseCode: '00',
            vnp_Message: 'QueryDR Success',
            vnp_TmnCode: 'TESTTMN1',
            vnp_TxnRef: 'MBTEST0001',
            vnp_Amount: '30000000',
            vnp_BankCode: 'NCB',
            vnp_PayDate: '20261211150512',
            vnp_TransactionNo: '14000001',
            vnp_TransactionType: '01',
            vnp_TransactionStatus: '00',
            vnp_OrderInfo: 'x',
          }),
        ),
      );
      const status = await adapter.queryTransaction(payment());
      expect(status).toMatchObject({
        state: 'SUCCEEDED',
        amount: 300_000,
        providerTxnId: '14000001',
      });

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe(CONFIG.apiUrl);
      const body = JSON.parse(String(init!.body)) as Record<string, string>;
      expect(body.vnp_Command).toBe('querydr');
      // The original vnp_CreateDate, i.e. Payment.createdAt in GMT+7.
      expect(body.vnp_TransactionDate).toBe('20261211150000');
      expect(body.vnp_SecureHash).toBe(
        signPipeData(CONFIG.hashSecret, pipeFields(body, PIPE_ORDER.queryRequest)),
      );
    });

    it('rejects a "00" answer with a bad checksum', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ vnp_ResponseCode: '00', vnp_TxnRef: 'MBTEST0001', vnp_SecureHash: 'ab' }),
      );
      await expect(adapter.queryTransaction(payment())).rejects.toBeInstanceOf(
        PaymentProviderError,
      );
    });

    it('maps 91 to NOT_FOUND and other codes to UNKNOWN', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ vnp_ResponseCode: '91' }));
      expect((await adapter.queryTransaction(payment())).state).toBe('NOT_FOUND');
      fetchMock.mockResolvedValueOnce(jsonResponse({ vnp_ResponseCode: '99' }));
      expect((await adapter.queryTransaction(payment())).state).toBe('UNKNOWN');
    });

    it('wraps network errors as retryable provider errors', async () => {
      fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
      await expect(adapter.queryTransaction(payment())).rejects.toMatchObject({ retryable: true });
    });
  });

  describe('refund', () => {
    it('sends a full refund (02) signed in the documented order', async () => {
      const fields = {
        vnp_ResponseId: 'R2',
        vnp_Command: 'refund',
        vnp_ResponseCode: '00',
        vnp_Message: 'Refund success',
        vnp_TmnCode: 'TESTTMN1',
        vnp_TxnRef: 'MBTEST0001',
        vnp_Amount: '30000000',
        vnp_BankCode: 'NCB',
        vnp_PayDate: '20261211160000',
        vnp_TransactionNo: '14000099',
        vnp_TransactionType: '02',
        vnp_TransactionStatus: '05',
        vnp_OrderInfo: 'x',
      };
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ...fields,
          vnp_SecureHash: signPipeData(
            CONFIG.hashSecret,
            pipeFields(fields, PIPE_ORDER.refundResponse),
          ),
        }),
      );
      const result = await adapter.refund(
        payment({ providerTxnId: '14000001' }),
        300_000,
        'SLOT_CONFLICT',
      );
      expect(result).toEqual({
        ok: true,
        retryable: false,
        providerRefundId: '14000099',
        resultCode: '00',
      });
      const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, string>;
      expect(body).toMatchObject({
        vnp_Command: 'refund',
        vnp_TransactionType: '02',
        vnp_Amount: '30000000',
        vnp_TransactionNo: '14000001',
        vnp_TransactionDate: '20261211150000',
      });
      expect(body.vnp_SecureHash).toBe(
        signPipeData(CONFIG.hashSecret, pipeFields(body, PIPE_ORDER.refundRequest)),
      );
    });

    it('uses 03 for a partial refund and classifies failures', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ vnp_ResponseCode: '95' }));
      const fatal = await adapter.refund(payment(), 100_000, 'CANCEL');
      expect(fatal).toMatchObject({ ok: false, retryable: false, resultCode: '95' });
      const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as Record<string, string>;
      expect(body.vnp_TransactionType).toBe('03');

      fetchMock.mockResolvedValueOnce(jsonResponse({ vnp_ResponseCode: '94' }));
      expect(await adapter.refund(payment(), 300_000, 'X')).toMatchObject({
        ok: false,
        retryable: true,
      });
    });
  });

  it('is unavailable without credentials', () => {
    const off = new VnpayAdapter(null, fetchMock as unknown as HttpFetch);
    expect(off.isConfigured()).toBe(false);
    expect(() => off.verifyCallback({ query: '' })).toThrow(PaymentProviderError);
  });
});

describe('VNPay codes', () => {
  it('maps acks to IPN RspCodes', () => {
    expect(vnpayIpnReply('OK').RspCode).toBe('00');
    expect(vnpayIpnReply('NOT_FOUND').RspCode).toBe('01');
    expect(vnpayIpnReply('ALREADY_PROCESSED').RspCode).toBe('02');
    expect(vnpayIpnReply('INVALID_AMOUNT').RspCode).toBe('04');
    expect(vnpayIpnReply('INVALID_SIGNATURE').RspCode).toBe('97');
    expect(vnpayIpnReply('ERROR').RspCode).toBe('99');
  });

  it('maps querydr transaction statuses', () => {
    expect(vnpTxnStatusToState('00')).toBe('SUCCEEDED');
    expect(vnpTxnStatusToState('01')).toBe('PENDING');
    expect(vnpTxnStatusToState('02')).toBe('FAILED');
    expect(vnpTxnStatusToState('04')).toBe('FAILED');
    expect(vnpTxnStatusToState('05')).toBe('REFUNDED');
    expect(vnpTxnStatusToState('06')).toBe('REFUNDED');
    expect(vnpTxnStatusToState('07')).toBe('UNKNOWN');
    expect(vnpTxnStatusToState('09')).toBe('SUCCEEDED');
  });
});

describe('VNPay field helpers', () => {
  it('strips diacritics and special characters from order info', () => {
    expect(sanitizeOrderInfo('Thanh toán lịch khám #MB-123 (Đà Nẵng)')).toBe(
      'Thanh toan lich kham MB 123 Da Nang',
    );
  });

  it('normalises client IPs', () => {
    expect(normalizeIp('::ffff:192.168.1.10')).toBe('192.168.1.10');
    expect(normalizeIp('::1')).toBe('127.0.0.1');
    expect(normalizeIp(undefined)).toBe('127.0.0.1');
    expect(normalizeIp('2001:db8::1')).toBe('2001:db8::1');
  });
});
