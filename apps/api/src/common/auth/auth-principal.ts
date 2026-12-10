import { type Role } from '@medibook/shared';

/** Authenticated caller attached to `req.user` by JwtAuthGuard. */
export interface AuthPrincipal {
  id: string;
  role: Role;
}

/** Access token claims (SYSTEM_DESIGN 10.1). `tv` mirrors User.tokenVersion. */
export interface AccessTokenClaims {
  sub: string;
  role: Role;
  tv: number;
}
