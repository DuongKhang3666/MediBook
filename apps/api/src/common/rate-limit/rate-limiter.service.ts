import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ErrorCode } from '@medibook/shared';
import type Redis from 'ioredis';
import { REDIS } from '../../infra/redis/redis.module';
import { AppException } from '../exceptions/app.exception';

export const RATE_LIMIT_PREFIX = 'ratelimit:';

/** Fixed-window counter in Redis, shared across API instances (SYSTEM_DESIGN 14). */
@Injectable()
export class RateLimiterService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Counts one hit for `key`; throws 429 once `limit` hits happened within `windowSeconds`. */
  async consume(key: string, limit: number, windowSeconds: number): Promise<void> {
    const redisKey = `${RATE_LIMIT_PREFIX}${key}`;
    const [[, count], , [, ttl]] = (await this.redis
      .multi()
      .incr(redisKey)
      .expire(redisKey, windowSeconds, 'NX')
      .ttl(redisKey)
      .exec()) as [[null, number], [null, number], [null, number]];
    if (count > limit) {
      throw new AppException(
        ErrorCode.TOO_MANY_REQUESTS,
        HttpStatus.TOO_MANY_REQUESTS,
        'Too many requests',
        { retryAfterSeconds: Math.max(ttl, 1) },
      );
    }
  }

  /**
   * For guards that must fail open: like `consume`, but gives up after `timeoutMs` when Redis
   * does not answer (the shared client queues commands while disconnected, so a plain call
   * would hang the request until Redis returns). Resolves false when the limiter was unavailable.
   */
  async consumeOrSkip(
    key: string,
    limit: number,
    windowSeconds: number,
    timeoutMs = 250,
  ): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    try {
      return await Promise.race([
        this.consume(key, limit, windowSeconds).then(() => true as const),
        timeout,
      ]);
    } catch (err) {
      if (err instanceof AppException) throw err;
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Current count in the window, or null when Redis does not answer within `timeoutMs`. */
  async peek(key: string, timeoutMs = 250): Promise<number | null> {
    const TIMED_OUT = Symbol('timeout');
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
    });
    try {
      const value = await Promise.race([this.redis.get(`${RATE_LIMIT_PREFIX}${key}`), timeout]);
      if (value === TIMED_OUT) return null;
      return value === null ? 0 : Number(value);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async reset(key: string): Promise<void> {
    await this.redis.del(`${RATE_LIMIT_PREFIX}${key}`);
  }
}
