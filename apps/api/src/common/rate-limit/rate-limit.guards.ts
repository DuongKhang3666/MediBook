import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Request } from 'express';
import { AppConfigService } from '../../config/app-config.service';
import { type AuthPrincipal } from '../auth/auth-principal';
import { RATE_LIMIT_KEY, type RouteRateLimit, SKIP_RATE_LIMIT_KEY } from './rate-limit.decorator';
import { RateLimiterService } from './rate-limiter.service';

type HttpRequest = Request & { user?: AuthPrincipal };

/**
 * Runs before authentication: every HTTP request counts against its IP
 * (`RATE_LIMIT_PER_MINUTE`, default 100). Fails open when Redis is unreachable, so a Redis
 * outage degrades protection instead of taking the whole API down.
 */
@Injectable()
export class IpRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(IpRateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiterService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const skip = this.reflector.getAllAndOverride<boolean | undefined>(SKIP_RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;
    const req = context.switchToHttp().getRequest<HttpRequest>();
    const counted = await this.limiter.consumeOrSkip(
      `ip:${req.ip ?? 'unknown'}`,
      this.config.get('RATE_LIMIT_PER_MINUTE'),
      60,
    );
    if (!counted) this.logger.warn('Rate limiter unavailable, request allowed');
    return true;
  }
}

/** Runs after authentication and roles: applies a route's @RateLimit per user. */
@Injectable()
export class RouteRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(RouteRateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiterService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const rule = this.reflector.get<RouteRateLimit | undefined>(
      RATE_LIMIT_KEY,
      context.getHandler(),
    );
    if (!rule) return true;
    const req = context.switchToHttp().getRequest<HttpRequest>();
    const who = req.user ? `user:${req.user.id}` : `ip:${req.ip ?? 'unknown'}`;
    const counted = await this.limiter.consumeOrSkip(
      `${rule.name}:${who}`,
      rule.limit,
      rule.windowSeconds,
    );
    if (!counted) this.logger.warn('Rate limiter unavailable, request allowed');
    return true;
  }
}
