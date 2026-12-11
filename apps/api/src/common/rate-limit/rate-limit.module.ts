import { Global, Module } from '@nestjs/common';
import { RateLimiterService } from './rate-limiter.service';

/** Shared Redis rate limiter (global guards, Bull Board, auth, payment callbacks). */
@Global()
@Module({
  providers: [RateLimiterService],
  exports: [RateLimiterService],
})
export class RateLimitModule {}
