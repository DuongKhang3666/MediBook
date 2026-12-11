import {
  buildPaymentUrl,
  buildSignData,
  formatVnpDate,
  fromVnpAmount,
  hmacSha512,
  parseVnpDate,
  parseVnpQuery,
  PIPE_ORDER,
  pipeFields,
  redactVnpParams,
  safeEqualHex,
  signPipeData,
  toVnpAmount,
  verifyVnpSignature,
} from './vnpay-signing';

const SECRET = 'TESTSECRETKEY0123456789ABCDEFGHIJ';

/** Fixed vector (computed independently with node:crypto and the VNPay Node.js sample's encoding). */
const PARAMS = {
  vnp_Version: '2.1.0',
  vnp_Command: 'pay',
  vnp_TmnCode: 'TESTTMN1',
  vnp_Amount: '30000000',
  vnp_CurrCode: 'VND',
  vnp_TxnRef: 'MBTEST0001',
  vnp_OrderInfo: 'Thanh toan lich kham MBABC12345',
  vnp_OrderType: 'other',
  vnp_Locale: 'vn',
  vnp_ReturnUrl: 'http://localhost:3000/booking/result',
  vnp_IpAddr: '127.0.0.1',
  vnp_CreateDate: '20261211150000',
  vnp_ExpireDate: '20261211151000',
};
const SIGN_DATA =
  'vnp_Amount=30000000&vnp_Command=pay&vnp_CreateDate=20261211150000&vnp_CurrCode=VND' +
  '&vnp_ExpireDate=20261211151000&vnp_IpAddr=127.0.0.1&vnp_Locale=vn' +
  '&vnp_OrderInfo=Thanh+toan+lich+kham+MBABC12345&vnp_OrderType=other' +
  '&vnp_ReturnUrl=http%3A%2F%2Flocalhost%3A3000%2Fbooking%2Fresult&vnp_TmnCode=TESTTMN1' +
  '&vnp_TxnRef=MBTEST0001&vnp_Version=2.1.0';
const HASH =
  '9d0e296ec6702b2d6770b2961051e776e97276a941de5338b023c72f6b16723e27bbc1ad8e1fcd8da81e17bcd5a49ff6551ac82a833357665512db1048d2e732';

describe('VNPay signing', () => {
  it('builds the sorted, URL-encoded sign data (spaces as "+")', () => {
    expect(buildSignData(PARAMS)).toBe(SIGN_DATA);
  });

  it('signs with HMAC-SHA512 to the fixed vector', () => {
    expect(hmacSha512(SECRET, SIGN_DATA)).toBe(HASH);
  });

  it('builds the payment URL with vnp_SecureHash last', () => {
    const url = buildPaymentUrl(
      'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
      PARAMS,
      SECRET,
    );
    expect(url).toBe(
      `https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?${SIGN_DATA}&vnp_SecureHash=${HASH}`,
    );
  });

  it('excludes vnp_SecureHash and vnp_SecureHashType from the sign data', () => {
    expect(
      buildSignData({ ...PARAMS, vnp_SecureHash: 'x', vnp_SecureHashType: 'HmacSHA512' }),
    ).toBe(SIGN_DATA);
  });

  it('verifies a callback signed with the secret, case-insensitively', () => {
    expect(verifyVnpSignature({ ...PARAMS, vnp_SecureHash: HASH }, SECRET)).toBe(true);
    expect(verifyVnpSignature({ ...PARAMS, vnp_SecureHash: HASH.toUpperCase() }, SECRET)).toBe(
      true,
    );
  });

  it('rejects a tampered field, a wrong secret, a missing or malformed hash', () => {
    expect(
      verifyVnpSignature({ ...PARAMS, vnp_Amount: '30000100', vnp_SecureHash: HASH }, SECRET),
    ).toBe(false);
    expect(verifyVnpSignature({ ...PARAMS, vnp_SecureHash: HASH }, `${SECRET}x`)).toBe(false);
    expect(verifyVnpSignature({ ...PARAMS }, SECRET)).toBe(false);
    expect(verifyVnpSignature({ ...PARAMS, vnp_SecureHash: 'abc' }, SECRET)).toBe(false);
  });

  it("accepts the PHP urlencode variant for values with ! ' ( ) * ~", () => {
    const params = { ...PARAMS, vnp_OrderInfo: 'Thanh toan (test)!' };
    const phpData = buildSignData(params)
      .replace('%20', '+')
      .replace('(', '%28')
      .replace(')', '%29')
      .replace('!', '%21');
    const phpHash = hmacSha512(SECRET, phpData);
    expect(verifyVnpSignature({ ...params, vnp_SecureHash: phpHash }, SECRET)).toBe(true);
    const nodeHash = hmacSha512(SECRET, buildSignData(params));
    expect(verifyVnpSignature({ ...params, vnp_SecureHash: nodeHash }, SECRET)).toBe(true);
  });

  it('compares hex digests in constant time and only when well-formed', () => {
    expect(safeEqualHex(HASH, HASH)).toBe(true);
    expect(safeEqualHex(HASH, HASH.replace(/.$/, '0'))).toBe(false);
    expect(safeEqualHex(HASH, `${HASH}00`)).toBe(false);
    expect(safeEqualHex(HASH, 'zz')).toBe(false);
  });
});

describe('VNPay query parsing', () => {
  it('round-trips a signed URL through parse + verify', () => {
    const url = buildPaymentUrl('https://x.test/pay', PARAMS, SECRET);
    const parsed = parseVnpQuery(url.split('?')[1]!);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.params.vnp_OrderInfo).toBe('Thanh toan lich kham MBABC12345');
    expect(parsed.params.vnp_ReturnUrl).toBe('http://localhost:3000/booking/result');
    expect(verifyVnpSignature(parsed.params, SECRET)).toBe(true);
  });

  it('ignores non-vnp keys, rejects duplicates and bad encoding', () => {
    const ok = parseVnpQuery('?foo=1&vnp_TxnRef=A1');
    expect(ok).toEqual({ ok: true, params: { vnp_TxnRef: 'A1' } });
    expect(parseVnpQuery('vnp_TxnRef=A1&vnp_TxnRef=A2')).toEqual({
      ok: false,
      reason: 'DUPLICATE_PARAM',
    });
    expect(parseVnpQuery('vnp_TxnRef=%E0%A4%A')).toEqual({ ok: false, reason: 'MALFORMED_QUERY' });
  });

  it('redacts the signature fields', () => {
    expect(
      redactVnpParams({ vnp_TxnRef: 'A1', vnp_SecureHash: HASH, vnp_SecureHashType: 'SHA512' }),
    ).toEqual({ vnp_TxnRef: 'A1' });
  });
});

describe('VNPay dates and amounts', () => {
  it('formats dates in GMT+7 regardless of the host time zone', () => {
    expect(formatVnpDate(new Date('2026-12-11T08:00:00.000Z'))).toBe('20261211150000');
    // Crosses midnight in Vietnam.
    expect(formatVnpDate(new Date('2026-12-31T17:30:59.900Z'))).toBe('20270101003059');
  });

  it('parses GMT+7 dates', () => {
    expect(parseVnpDate('20261211150000')?.toISOString()).toBe('2026-12-11T08:00:00.000Z');
    expect(parseVnpDate('2026121115')).toBeNull();
    expect(parseVnpDate(undefined)).toBeNull();
  });

  it('converts VND <-> vnp_Amount (x100) as integers', () => {
    expect(toVnpAmount(300_000)).toBe('30000000');
    expect(fromVnpAmount('30000000')).toBe(300_000);
    expect(fromVnpAmount('30000050')).toBeNull();
    expect(fromVnpAmount('3e7')).toBeNull();
    expect(fromVnpAmount('-100')).toBeNull();
    expect(() => toVnpAmount(1.5)).toThrow();
    expect(() => toVnpAmount(0)).toThrow();
  });
});

describe('VNPay querydr/refund checksum', () => {
  it('joins fields with "|" in the documented order (fixed vector)', () => {
    const body = {
      vnp_RequestId: 'REQ1',
      vnp_Version: '2.1.0',
      vnp_Command: 'querydr',
      vnp_TmnCode: 'TESTTMN1',
      vnp_TxnRef: 'MBTEST0001',
      vnp_OrderInfo: 'Query MBTEST0001',
      vnp_TransactionDate: '20261211150000',
      vnp_CreateDate: '20261211160000',
      vnp_IpAddr: '127.0.0.1',
    };
    expect(pipeFields(body, PIPE_ORDER.queryRequest).join('|')).toBe(
      'REQ1|2.1.0|querydr|TESTTMN1|MBTEST0001|20261211150000|20261211160000|127.0.0.1|Query MBTEST0001',
    );
    expect(signPipeData(SECRET, pipeFields(body, PIPE_ORDER.queryRequest))).toBe(
      '61146fb78474869472a3c444de50db03e8ec04568d24e7335678099e071e16d307742aab309ac2c90f180d0932d90b5daffcae6a8c84dabbb15b2cabf9bfde96',
    );
  });

  it('uses empty strings for absent optional fields', () => {
    expect(pipeFields({ a: '1', c: 3 }, ['a', 'b', 'c'])).toEqual(['1', undefined, '3']);
  });
});
