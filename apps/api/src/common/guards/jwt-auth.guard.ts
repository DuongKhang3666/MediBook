import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ErrorCode, type Role } from '@medibook/shared';
import { type Request } from 'express';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { type AccessTokenClaims, type AuthPrincipal } from '../auth/auth-principal';
import { OPTIONAL_AUTH_KEY } from '../decorators/optional-auth.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AppException } from '../exceptions/app.exception';

/**
 * Global guard: every route needs a valid Bearer access token unless marked @Public().
 * Public routes marked @OptionalAuth() also get `req.user` when a valid token is sent.
 * The user row is re-read so deactivation, role changes and tokenVersion bumps
 * ("log out everywhere") take effect before the token expires.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<Request & { user?: AuthPrincipal }>();
    const token = extractBearer(req.headers.authorization);

    if (isPublic) {
      const optional = this.reflector.getAllAndOverride<boolean | undefined>(OPTIONAL_AUTH_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (optional && token) {
        try {
          const principal = await this.resolve(token);
          if (principal) req.user = principal;
        } catch {
          // DB trouble: serve the public route anonymously rather than failing it.
        }
      }
      return true;
    }

    if (!token) throw unauthorized();
    const principal = await this.resolve(token);
    if (!principal) throw unauthorized();
    req.user = principal;
    return true;
  }

  private resolve(token: string): Promise<AuthPrincipal | null> {
    return resolveAccessToken(this.jwt, this.prisma, token);
  }
}

/**
 * Verifies an access token (HS256) and re-reads the user: null when the token is invalid, the
 * user is inactive or `tokenVersion` changed. Shared with the Socket.IO handshake (SYSTEM_DESIGN 7.2).
 */
export async function resolveAccessToken(
  jwt: JwtService,
  prisma: PrismaService,
  token: string,
): Promise<AuthPrincipal | null> {
  let claims: AccessTokenClaims;
  try {
    claims = await jwt.verifyAsync<AccessTokenClaims>(token, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  if (typeof claims.sub !== 'string' || typeof claims.tv !== 'number') return null;

  const user = await prisma.user.findUnique({
    where: { id: claims.sub },
    select: { id: true, role: true, isActive: true, tokenVersion: true },
  });
  if (!user || !user.isActive || user.tokenVersion !== claims.tv) return null;
  return { id: user.id, role: user.role as Role };
}

function extractBearer(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const [scheme, value] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && value ? value : undefined;
}

function unauthorized(): AppException {
  return new AppException(ErrorCode.UNAUTHORIZED, HttpStatus.UNAUTHORIZED, 'Unauthorized');
}
