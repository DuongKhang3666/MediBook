import { Inject, Injectable, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ErrorCode } from '@medibook/shared';
import { type Socket } from 'socket.io';
import { AppException } from '../../common/exceptions/app.exception';
import { resolveClientIp, type TrustProxyFn } from '../../common/rate-limit/client-ip';
import { RateLimiterService } from '../../common/rate-limit/rate-limiter.service';

/** Socket.IO limits (SYSTEM_DESIGN 14), next to the HTTP ones. */
export interface SocketRateLimits {
  /**
   * New handshakes per client IP, per namespace, per minute. Counted in Redis, so the budget is
   * shared by every API instance. Generous enough for a NAT/CGNAT address shared by a few
   * patients reloading pages; a flood (each `/notifications` handshake costs a JWT check and a
   * DB read) is cut at one per second.
   */
  connectionsPerIpPerMinute: number;
  /** `booking:subscribe` + `booking:unsubscribe` per socket per minute, counted in memory. */
  roomEventsPerSocketPerMinute: number;
}

export const DEFAULT_SOCKET_RATE_LIMITS: SocketRateLimits = {
  connectionsPerIpPerMinute: 60,
  roomEventsPerSocketPerMinute: 60,
};

/** Injection token, so tests can lower or lift the limits without touching the environment. */
export const SOCKET_RATE_LIMITS = Symbol('SOCKET_RATE_LIMITS');

export interface SocketErrorData {
  code: ErrorCode;
  retryAfterSeconds?: number;
}

/**
 * Handshake rejection as the client sees it: `connect_error` with `err.message === code`
 * (like the existing UNAUTHORIZED rejection) and `err.data.code`.
 */
export function socketError(
  code: ErrorCode,
  extra: Omit<SocketErrorData, 'code'> = {},
): Error & { data: SocketErrorData } {
  return Object.assign(new Error(code), { data: { code, ...extra } });
}

type SocketMiddleware = (socket: Socket, next: (err?: Error) => void) => void;

/** The parts of the Express app read here. */
interface ExpressSettings {
  get?: (setting: string) => unknown;
}

/**
 * Per-IP limit on new Socket.IO connections, installed as namespace middleware (`nsp.use`) in
 * each gateway's `afterInit`, before any authentication work. Fails open like the HTTP
 * IpRateLimitGuard: when Redis errors or does not answer within 250ms the handshake goes on.
 */
@Injectable()
export class SocketConnectionLimiter {
  private readonly logger = new Logger(SocketConnectionLimiter.name);

  constructor(
    private readonly limiter: RateLimiterService,
    private readonly adapterHost: HttpAdapterHost,
    @Inject(SOCKET_RATE_LIMITS) private readonly limits: SocketRateLimits,
  ) {}

  /** Client IP of a handshake, resolved like Express `req.ip` (same TRUST_PROXY rules). */
  clientIp(socket: Socket): string {
    return resolveClientIp(
      socket.handshake.address,
      socket.handshake.headers['x-forwarded-for'],
      this.trustProxyFn(),
    );
  }

  middleware(namespace: string): SocketMiddleware {
    const scope = namespace.replace(/^\//, '');
    return (socket, next) => {
      const key = `ws-conn:${scope}:ip:${this.clientIp(socket)}`;
      this.limiter.consumeOrSkip(key, this.limits.connectionsPerIpPerMinute, 60).then(
        (counted) => {
          if (!counted) this.logger.warn('Rate limiter unavailable, socket handshake allowed');
          next();
        },
        (err: unknown) => {
          if (err instanceof AppException && err.code === ErrorCode.TOO_MANY_REQUESTS) {
            const details = err.details as { retryAfterSeconds?: number } | undefined;
            next(
              socketError(ErrorCode.TOO_MANY_REQUESTS, {
                retryAfterSeconds: details?.retryAfterSeconds,
              }),
            );
            return;
          }
          // consumeOrSkip only throws the 429; anything else is unexpected, so stay open.
          this.logger.warn(`Socket rate limit check failed: ${(err as Error).message}`);
          next();
        },
      );
    };
  }

  /**
   * Express compiles TRUST_PROXY (set in app.setup.ts) into `trust proxy fn`, the function
   * `req.ip` uses. Reading it at handshake time keeps sockets and HTTP on one source of truth.
   * Without an Express app nothing is trusted (the socket peer address is used).
   */
  private trustProxyFn(): TrustProxyFn | undefined {
    const app = this.adapterHost.httpAdapter?.getInstance<ExpressSettings>();
    const fn = typeof app?.get === 'function' ? app.get('trust proxy fn') : undefined;
    return typeof fn === 'function' ? (fn as TrustProxyFn) : undefined;
  }
}

/**
 * Fixed one-minute window per socket, kept in memory. A socket lives on exactly one API
 * instance for its whole life (websocket transport only, no reconnection onto the same id), so
 * a local counter sees every event of that socket; it needs no Redis round trip per event and
 * cannot fail open. The WeakMap entry goes away with the socket. Reconnecting to reset the
 * window is bounded by the per-IP connection limit.
 */
export class SocketEventThrottle {
  private readonly windows = new WeakMap<Socket, { startedAt: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one event; false when the socket already used its budget for this window. */
  tryConsume(socket: Socket): boolean {
    const now = this.now();
    const window = this.windows.get(socket);
    if (!window || now - window.startedAt >= this.windowMs) {
      this.windows.set(socket, { startedAt: now, count: 1 });
      return true;
    }
    window.count++;
    return window.count <= this.limit;
  }
}
