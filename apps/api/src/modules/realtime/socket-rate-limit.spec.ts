import { type HttpAdapterHost } from '@nestjs/core';
import type Redis from 'ioredis';
import { type Socket } from 'socket.io';
import { type TrustProxyFn } from '../../common/rate-limit/client-ip';
import { RateLimiterService } from '../../common/rate-limit/rate-limiter.service';
import {
  DEFAULT_SOCKET_RATE_LIMITS,
  SocketConnectionLimiter,
  SocketEventThrottle,
} from './socket-rate-limit';

/** Redis stub answering the limiter's MULTI with `count` hits and `ttl` seconds left. */
function redisCounting(count: number, ttl = 42): Redis {
  const chain = {
    incr: () => chain,
    expire: () => chain,
    ttl: () => chain,
    exec: () =>
      Promise.resolve([
        [null, count],
        [null, 0],
        [null, ttl],
      ]),
  };
  return { multi: () => chain } as unknown as Redis;
}

function redisFailing(exec: () => Promise<unknown>): Redis {
  const chain = { incr: () => chain, expire: () => chain, ttl: () => chain, exec };
  return { multi: () => chain } as unknown as Redis;
}

/** HttpAdapterHost whose Express app holds `trust proxy fn` (undefined: no Express app). */
function adapterHost(trust?: TrustProxyFn): HttpAdapterHost {
  const app = trust
    ? { get: (setting: string) => (setting === 'trust proxy fn' ? trust : undefined) }
    : undefined;
  return {
    httpAdapter: app ? { getInstance: () => app } : undefined,
  } as unknown as HttpAdapterHost;
}

function handshake(address: string, forwardedFor?: string): Socket {
  return {
    handshake: { address, headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {} },
  } as unknown as Socket;
}

function runMiddleware(
  limiter: SocketConnectionLimiter,
  socket: Socket,
): Promise<Error | undefined> {
  return new Promise((resolve) => limiter.middleware('/booking')(socket, resolve));
}

const loopbackOnly: TrustProxyFn = (addr) => addr === '127.0.0.1';

describe('SocketConnectionLimiter', () => {
  it('lets a handshake under the limit through and keys on namespace + client IP', async () => {
    const service = new RateLimiterService(redisCounting(1));
    const consume = jest.spyOn(service, 'consumeOrSkip');
    const limiter = new SocketConnectionLimiter(
      service,
      adapterHost(loopbackOnly),
      DEFAULT_SOCKET_RATE_LIMITS,
    );
    await expect(
      runMiddleware(limiter, handshake('127.0.0.1', '203.0.113.9')),
    ).resolves.toBeUndefined();
    expect(consume).toHaveBeenCalledWith(
      'ws-conn:booking:ip:203.0.113.9',
      DEFAULT_SOCKET_RATE_LIMITS.connectionsPerIpPerMinute,
      60,
    );
  });

  it('rejects the handshake over the limit with TOO_MANY_REQUESTS in message and data', async () => {
    const limit = DEFAULT_SOCKET_RATE_LIMITS.connectionsPerIpPerMinute;
    const limiter = new SocketConnectionLimiter(
      new RateLimiterService(redisCounting(limit + 1, 17)),
      adapterHost(loopbackOnly),
      DEFAULT_SOCKET_RATE_LIMITS,
    );
    const err = (await runMiddleware(limiter, handshake('198.51.100.4'))) as Error & {
      data?: unknown;
    };
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('TOO_MANY_REQUESTS');
    // retryAfterSeconds comes from RateLimiterService (see its TTL handling).
    expect(err.data).toEqual({ code: 'TOO_MANY_REQUESTS', retryAfterSeconds: expect.any(Number) });
  });

  it('fails open when Redis errors', async () => {
    const limiter = new SocketConnectionLimiter(
      new RateLimiterService(redisFailing(() => Promise.reject(new Error('ECONNREFUSED')))),
      adapterHost(loopbackOnly),
      DEFAULT_SOCKET_RATE_LIMITS,
    );
    await expect(runMiddleware(limiter, handshake('198.51.100.4'))).resolves.toBeUndefined();
  });

  it('fails open when Redis does not answer (250ms)', async () => {
    const limiter = new SocketConnectionLimiter(
      new RateLimiterService(redisFailing(() => new Promise(() => undefined))),
      adapterHost(loopbackOnly),
      DEFAULT_SOCKET_RATE_LIMITS,
    );
    await expect(runMiddleware(limiter, handshake('198.51.100.4'))).resolves.toBeUndefined();
  });

  it('derives the IP with the Express trust function, ignoring X-Forwarded-For from untrusted peers', () => {
    const limiter = new SocketConnectionLimiter(
      new RateLimiterService(redisCounting(1)),
      adapterHost(loopbackOnly),
      DEFAULT_SOCKET_RATE_LIMITS,
    );
    expect(limiter.clientIp(handshake('127.0.0.1', '1.1.1.1, 203.0.113.9'))).toBe('203.0.113.9');
    expect(limiter.clientIp(handshake('198.51.100.4', '203.0.113.9'))).toBe('198.51.100.4');
    // No Express app: nothing is trusted.
    const bare = new SocketConnectionLimiter(
      new RateLimiterService(redisCounting(1)),
      adapterHost(),
      DEFAULT_SOCKET_RATE_LIMITS,
    );
    expect(bare.clientIp(handshake('127.0.0.1', '203.0.113.9'))).toBe('127.0.0.1');
  });
});

describe('SocketEventThrottle', () => {
  it('allows `limit` events per window per socket, then resets with the next window', () => {
    let now = 1_000;
    const throttle = new SocketEventThrottle(2, 60_000, () => now);
    const a = {} as Socket;
    const b = {} as Socket;
    expect([throttle.tryConsume(a), throttle.tryConsume(a), throttle.tryConsume(a)]).toEqual([
      true,
      true,
      false,
    ]);
    expect(throttle.tryConsume(b)).toBe(true);
    now += 59_999;
    expect(throttle.tryConsume(a)).toBe(false);
    now += 1;
    expect(throttle.tryConsume(a)).toBe(true);
  });
});
