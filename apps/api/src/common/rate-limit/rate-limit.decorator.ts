import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'rateLimit';
export const SKIP_RATE_LIMIT_KEY = 'skipRateLimit';

export interface RouteRateLimit {
  /** Key namespace, e.g. "hold". */
  name: string;
  limit: number;
  windowSeconds: number;
}

/**
 * Per-user limit for one route, on top of the global per-IP limit (SYSTEM_DESIGN 14).
 * Counted after authentication, so it keys on the signed-in user (IP for anonymous callers).
 */
export const RateLimit = (rule: RouteRateLimit): MethodDecorator =>
  SetMetadata(RATE_LIMIT_KEY, rule);

/**
 * Exempts a route or controller from the global per-IP limit: payment callbacks (they have
 * their own limiter, and gateways retry in bursts) and health checks.
 */
export const SkipRateLimit = (): MethodDecorator & ClassDecorator =>
  SetMetadata(SKIP_RATE_LIMIT_KEY, true);
