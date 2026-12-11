import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { type Request } from 'express';
import { type AuthPrincipal } from '../../common/auth/auth-principal';

/**
 * `req.user` when present, else undefined. Use with @Public() + @OptionalAuth(): JwtAuthGuard then
 * sets it only when the request carries a valid access token.
 */
export const OptionalUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthPrincipal | undefined =>
    ctx.switchToHttp().getRequest<Request & { user?: AuthPrincipal }>().user,
);
