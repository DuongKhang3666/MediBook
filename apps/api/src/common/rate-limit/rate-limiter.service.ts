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
    const [[, count], [, ttl]] = (await this.redis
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

  async reset(key: string): Promise<void> {
    await this.redis.del(`${RATE_LIMIT_PREFIX}${key}`);
  }
}
