import {
  buildRawSignature,
  MOMO_SIGNATURE_FIELDS,
  normalizeMomoBody,
  redactMomoParams,
  signMomo,
  verifyMomoSignature,
} from './momo-signing';

const SECRET = 'E2E-MOMO-SECRET-KEY-0123456789abcdef';
const ACCESS_KEY = 'TESTACCESSKEY01';

/** IPN body as MoMo sends it (numbers are JSON numbers). */
const IPN = {
  partnerCode: 'MOMOTEST0001',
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
};

// Fixed vectors, computed independently with node:crypto HMAC-SHA256 over the raw strings below.
const IPN_RAW =
  'accessKey=TESTACCESSKEY01&amount=250000&extraData=&message=Thành công.&orderId=MBTEST0001' +
  '&orderInfo=Thanh toán lịch khám MBABC12345&orderType=momo_wallet&partnerCode=MOMOTEST0001' +
  '&payType=qr&requestId=req-0001&responseTime=1765440312000&resultCode=0&transId=4088878653';
const IPN_SIG = 'efdeec6c3fac70224cef00e80ecf2e8f6920627b702620d2907bb4912e08c9de';

describe('MoMo signing', () => {
  it('builds the IPN raw signature in the documented order and signs it (fixed vector)', () => {
    const norm = normalizeMomoBody(IPN);
    expect(norm.ok).toBe(true);
    if (!norm.ok) return;
    const values = { ...norm.params, accessKey: ACCESS_KEY };
    expect(buildRawSignature(values, MOMO_SIGNATURE_FIELDS.callback)).toBe(IPN_RAW);
    expect(signMomo(SECRET, values, MOMO_SIGNATURE_FIELDS.callback)).toBe(IPN_SIG);
  });

  it('signs create, query and refund requests (fixed vectors)', () => {
    const create = {
      accessKey: ACCESS_KEY,
      amount: 250000,
      extraData: '',
      ipnUrl: 'https://api.example.test/api/v1/payments/momo/ipn',
      orderId: 'MBTEST0001',
      orderInfo: 'Thanh toán lịch khám MBABC12345',
      partnerCode: 'MOMOTEST0001',
      redirectUrl: 'http://localhost:3000/booking/result',
      requestId: 'req-0001',
      requestType: 'captureWallet',
    };
    expect(signMomo(SECRET, create, MOMO_SIGNATURE_FIELDS.create)).toBe(
      '55ee4cd0f8fd9d5260b6a96424dbafcfc97c587e026444b71762e8f792d8562d',
    );
    const refund = {
      accessKey: ACCESS_KEY,
      amount: 250000,
      description: 'Hoan tien',
      orderId: 'MBTEST0001-RF',
      partnerCode: 'MOMOTEST0001',
      requestId: 'req-0002',
      transId: '4088878653',
    };
    expect(signMomo(SECRET, refund, MOMO_SIGNATURE_FIELDS.refund)).toBe(
      'd3fbdc241497bfe8cf57ce5dde1c99ef4426e762ff188ab771bd6328d1a2767d',
    );
    const query = {
      accessKey: ACCESS_KEY,
      orderId: 'MBTEST0001',
      partnerCode: 'MOMOTEST0001',
      requestId: 'req-0003',
    };
    expect(buildRawSignature(query, MOMO_SIGNATURE_FIELDS.query)).toBe(
      'accessKey=TESTACCESSKEY01&orderId=MBTEST0001&partnerCode=MOMOTEST0001&requestId=req-0003',
    );
    expect(signMomo(SECRET, query, MOMO_SIGNATURE_FIELDS.query)).toBe(
      '1573177bfbb2f835f0999b197756f9302200a93ec311d3c0f2aec24d35f36291',
    );
  });

  it('verifies in constant time; rejects tampering, wrong secret, malformed signatures', () => {
    const values = { ...normalize(IPN), accessKey: ACCESS_KEY };
    const fields = MOMO_SIGNATURE_FIELDS.callback;
    expect(verifyMomoSignature(SECRET, values, fields, IPN_SIG)).toBe(true);
    expect(verifyMomoSignature(SECRET, values, fields, IPN_SIG.toUpperCase())).toBe(true);
    expect(verifyMomoSignature(SECRET, { ...values, amount: '1000' }, fields, IPN_SIG)).toBe(false);
    expect(verifyMomoSignature(`${SECRET}x`, values, fields, IPN_SIG)).toBe(false);
    expect(verifyMomoSignature(SECRET, values, fields, undefined)).toBe(false);
    expect(verifyMomoSignature(SECRET, values, fields, 'abcd')).toBe(false);
  });

  it('normalises the IPN body defensively', () => {
    expect(normalizeMomoBody(null)).toMatchObject({ ok: false });
    expect(normalizeMomoBody([1])).toMatchObject({ ok: false });
    expect(normalizeMomoBody({ ...IPN, amount: { $gt: 0 } })).toMatchObject({ ok: false });
    expect(normalizeMomoBody({ ...IPN, transId: 2 ** 60 })).toMatchObject({ ok: false });
    expect(normalize({ ...IPN, unknown: 'x' })).not.toHaveProperty('unknown');
  });

  it('redacts the signature', () => {
    expect(redactMomoParams({ orderId: 'A', signature: IPN_SIG })).toEqual({ orderId: 'A' });
  });
});

function normalize(body: unknown): Record<string, string> {
  const r = normalizeMomoBody(body);
  if (!r.ok) throw new Error(r.reason);
  return r.params;
}
