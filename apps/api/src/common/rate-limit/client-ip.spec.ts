import { resolveClientIp, type TrustProxyFn } from './client-ip';

// Trust functions shaped like the ones Express compiles from TRUST_PROXY.
const hops =
  (n: number): TrustProxyFn =>
  (_addr, i) =>
    i < n;
const loopback: TrustProxyFn = (addr) => addr === '127.0.0.1' || addr === '::1';

describe('resolveClientIp (same walk as Express req.ip)', () => {
  it('uses the socket address when nothing is trusted', () => {
    expect(resolveClientIp('198.51.100.4', '203.0.113.9')).toBe('198.51.100.4');
    expect(resolveClientIp('198.51.100.4', '203.0.113.9', () => false)).toBe('198.51.100.4');
  });

  it('takes exactly N hops from the right with a hop count', () => {
    const xff = '6.6.6.6, 203.0.113.9, 10.0.0.2';
    expect(resolveClientIp('10.0.0.1', xff, hops(1))).toBe('10.0.0.2');
    expect(resolveClientIp('10.0.0.1', xff, hops(2))).toBe('203.0.113.9');
    // A client-forged leftmost entry is never reached unless every hop is trusted.
    expect(resolveClientIp('10.0.0.1', '203.0.113.9', hops(5))).toBe('203.0.113.9');
  });

  it('stops at the first untrusted address (loopback)', () => {
    expect(resolveClientIp('127.0.0.1', '6.6.6.6, 203.0.113.9')).toBe('127.0.0.1');
    expect(resolveClientIp('127.0.0.1', '6.6.6.6, 203.0.113.9', loopback)).toBe('203.0.113.9');
    expect(resolveClientIp('198.51.100.4', '127.0.0.1', loopback)).toBe('198.51.100.4');
  });

  it('handles blanks, repeated headers and a missing peer address', () => {
    expect(resolveClientIp('127.0.0.1', ' , 203.0.113.9 ,', loopback)).toBe('203.0.113.9');
    expect(resolveClientIp('127.0.0.1', ['6.6.6.6', '203.0.113.9'], loopback)).toBe('203.0.113.9');
    expect(resolveClientIp('127.0.0.1', undefined, loopback)).toBe('127.0.0.1');
    expect(resolveClientIp(undefined, undefined)).toBe('unknown');
  });
});
