import { SetMetadata } from '@nestjs/common';

export const OPTIONAL_AUTH_KEY = 'optionalAuth';

/**
 * On a @Public() route: attach `req.user` when the request carries a valid access token, and
 * serve it anonymously otherwise (bad, expired or unverifiable tokens never cause a 401/500).
 * Opt-in per route so cached public endpoints do not pay a user lookup.
 */
export const OptionalAuth = (): MethodDecorator & ClassDecorator =>
  SetMetadata(OPTIONAL_AUTH_KEY, true);
