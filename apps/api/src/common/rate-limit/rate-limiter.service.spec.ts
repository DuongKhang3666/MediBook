import type Redis from 'ioredis';
import { AppException } from '../exceptions/app.exception';
import { RateLimiterService } from './rate-limiter.service';

function redisWith(exec: () => Promise<unknown>, get?: () => Promise<string | null>) {
  const chain = { incr: () => chain, expire: () => chain, ttl: () => chain, exec };
  return { multi: () => chain, get: get ?? (() => Promise.resolve(null)) } as unknown as Redis;
}

describe('RateLimiterService', () => {
  it('consumeOrSkip throws 429 over the limit and counts otherwise', async () => {
    const over = new RateLimiterService(
      redisWith(() =>
        Promise.resolve([
          [null, 6],
          [null, 1],
          [null, 30],
        ]),
      ),
    );
    await expect(over.consumeOrSkip('k', 5, 60)).rejects.toBeInstanceOf(AppException);
    // retryAfterSeconds is the key's TTL (3rd reply), not the EXPIRE result (2nd).
    await expect(over.consume('k', 5, 60)).rejects.toMatchObject({
      details: { retryAfterSeconds: 30 },
    });
    const under = new RateLimiterService(
      redisWith(() =>
        Promise.resolve([
          [null, 1],
          [null, 1],
          [null, 60],
        ]),
      ),
    );
    await expect(under.consumeOrSkip('k', 5, 60)).resolves.toBe(true);
  });

  it('gives up (false) when Redis hangs or fails, instead of blocking the request', async () => {
    const hanging = new RateLimiterService(redisWith(() => new Promise(() => undefined)));
    await expect(hanging.consumeOrSkip('k', 5, 60, 20)).resolves.toBe(false);
    const failing = new RateLimiterService(redisWith(() => Promise.reject(new Error('down'))));
    await expect(failing.consumeOrSkip('k', 5, 60)).resolves.toBe(false);
  });

  it('peek reads the count, 0 when absent, null when Redis hangs', async () => {
    const svc = (get: () => Promise<string | null>) =>
      new RateLimiterService(redisWith(() => Promise.resolve([]), get));
    await expect(svc(() => Promise.resolve('7')).peek('k')).resolves.toBe(7);
    await expect(svc(() => Promise.resolve(null)).peek('k')).resolves.toBe(0);
    await expect(svc(() => new Promise(() => undefined)).peek('k', 20)).resolves.toBeNull();
  });
});
