import { HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@medibook/shared';
import { type AppConfigService } from '../../config/app-config.service';
import { AppException } from '../exceptions/app.exception';
import { RATE_LIMIT_KEY, SKIP_RATE_LIMIT_KEY } from './rate-limit.decorator';
import { IpRateLimitGuard, RouteRateLimitGuard } from './rate-limit.guards';
import { type RateLimiterService } from './rate-limiter.service';

function context(meta: Record<string, unknown>, req: Record<string, unknown>) {
  const handler = () => undefined;
  for (const [k, v] of Object.entries(meta)) Reflect.defineMetadata(k, v, handler);
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as never;
}

const tooMany = new AppException(ErrorCode.TOO_MANY_REQUESTS, HttpStatus.TOO_MANY_REQUESTS);
const config = { get: () => 100 } as unknown as AppConfigService;

describe('IpRateLimitGuard', () => {
  it('counts every request per IP with the configured limit', async () => {
    const limiter = { consumeOrSkip: jest.fn().mockResolvedValue(true) };
    const guard = new IpRateLimitGuard(
      new Reflector(),
      limiter as unknown as RateLimiterService,
      config,
    );
    await expect(guard.canActivate(context({}, { ip: '1.2.3.4' }))).resolves.toBe(true);
    expect(limiter.consumeOrSkip).toHaveBeenCalledWith('ip:1.2.3.4', 100, 60);
  });

  it('skips exempt routes, rethrows 429 and fails open when Redis does not answer', async () => {
    const limiter = { consumeOrSkip: jest.fn() };
    const guard = new IpRateLimitGuard(
      new Reflector(),
      limiter as unknown as RateLimiterService,
      config,
    );
    await guard.canActivate(context({ [SKIP_RATE_LIMIT_KEY]: true }, { ip: 'x' }));
    expect(limiter.consumeOrSkip).not.toHaveBeenCalled();
    limiter.consumeOrSkip.mockRejectedValueOnce(tooMany);
    await expect(guard.canActivate(context({}, { ip: 'x' }))).rejects.toBe(tooMany);
    limiter.consumeOrSkip.mockResolvedValueOnce(false);
    await expect(guard.canActivate(context({}, { ip: 'x' }))).resolves.toBe(true);
  });
});

describe('RouteRateLimitGuard', () => {
  it('keys a @RateLimit route on the signed-in user, else the IP', async () => {
    const limiter = { consumeOrSkip: jest.fn().mockResolvedValue(true) };
    const guard = new RouteRateLimitGuard(
      new Reflector(),
      limiter as unknown as RateLimiterService,
    );
    const rule = { name: 'hold', limit: 10, windowSeconds: 60 };
    await guard.canActivate(context({ [RATE_LIMIT_KEY]: rule }, { ip: 'x', user: { id: 'u1' } }));
    await guard.canActivate(context({ [RATE_LIMIT_KEY]: rule }, { ip: 'x' }));
    await guard.canActivate(context({}, { ip: 'x' }));
    expect(limiter.consumeOrSkip.mock.calls).toEqual([
      ['hold:user:u1', 10, 60],
      ['hold:ip:x', 10, 60],
    ]);
  });
});
