import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode, type Role } from '@medibook/shared';
import { type Request } from 'express';
import { type AuthPrincipal } from '../auth/auth-principal';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AppException } from '../exceptions/app.exception';

/** Runs after JwtAuthGuard. Only checks the role; ownership is checked in services (SYSTEM_DESIGN 10.4). */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;

    const user = context.switchToHttp().getRequest<Request & { user?: AuthPrincipal }>().user;
    if (user && roles.includes(user.role)) return true;
    throw new AppException(ErrorCode.FORBIDDEN, HttpStatus.FORBIDDEN, 'Forbidden');
  }
}
