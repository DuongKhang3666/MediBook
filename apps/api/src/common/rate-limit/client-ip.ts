/**
 * Client IP outside Express (Socket.IO handshakes), resolved exactly like Express's `req.ip`
 * so every rate limit keys on the same address for HTTP and sockets.
 *
 * Express computes `req.ip` with `proxy-addr`: the socket address first, then the
 * X-Forwarded-For entries from right to left; it walks that list while the current hop is
 * trusted (`trust proxy fn`, compiled from TRUST_PROXY) and returns the first untrusted address,
 * or the leftmost one when every hop is trusted. Entries an untrusted client wrote further left
 * are never reached, so X-Forwarded-For cannot be spoofed past TRUST_PROXY.
 */

/** Express's compiled `trust proxy fn`: is the address at `hop` (0 = socket peer) a proxy? */
export type TrustProxyFn = (address: string, hop: number) => boolean;

/** Without a trust function nothing is trusted: the socket peer is the client. */
const TRUST_NOTHING: TrustProxyFn = () => false;

export function resolveClientIp(
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trust: TrustProxyFn = TRUST_NOTHING,
): string {
  const addresses = [remoteAddress ?? '', ...parseForwardedFor(forwardedFor)];
  let i = 0;
  // Same walk as proxy-addr's `alladdrs`: stop at the first hop that is not a trusted proxy.
  while (i < addresses.length - 1 && trust(addresses[i]!, i)) i++;
  return addresses[i] || 'unknown';
}

/** X-Forwarded-For entries, nearest hop first (like the `forwarded` package: blanks dropped). */
function parseForwardedFor(header: string | string[] | undefined): string[] {
  if (header === undefined) return [];
  const raw = Array.isArray(header) ? header.join(',') : header;
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .reverse();
}
