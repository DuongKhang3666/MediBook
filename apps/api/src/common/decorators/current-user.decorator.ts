import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { type Request } from 'express';
import { type AuthPrincipal } from '../auth/auth-principal';

/** Injects the authenticated principal set by JwtAuthGuard. Only use on non-public routes. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthPrincipal => {
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthPrincipal }>();
    if (!req.user) {
      // Programming error: @CurrentUser on a @Public route.
      throw new Error('CurrentUser used on a route without an authenticated principal');
    }
    return req.user;
  },
);
