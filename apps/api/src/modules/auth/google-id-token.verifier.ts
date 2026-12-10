import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@medibook/shared';
import { OAuth2Client } from 'google-auth-library';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

/** Abstract so tests can swap in a fake without calling Google. */
export abstract class GoogleIdTokenVerifier {
  abstract verify(idToken: string): Promise<GoogleIdentity>;
}

/** Verifies Google ID tokens (signature, expiry, `aud = GOOGLE_CLIENT_ID`) (SYSTEM_DESIGN 10.3). */
@Injectable()
export class GoogleAuthLibraryVerifier extends GoogleIdTokenVerifier {
  private readonly client = new OAuth2Client();
  private readonly clientId: string | undefined;

  constructor(config: AppConfigService) {
    super();
    this.clientId = config.get('GOOGLE_CLIENT_ID');
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    if (!this.clientId) {
      throw new AppException(
        ErrorCode.INTERNAL_ERROR,
        HttpStatus.SERVICE_UNAVAILABLE,
        'Google sign-in is not configured',
      );
    }
    let payload;
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: this.clientId });
      payload = ticket.getPayload();
    } catch {
      throw invalidGoogleToken();
    }
    if (!payload?.sub || !payload.email) throw invalidGoogleToken();
    return {
      sub: payload.sub,
      email: payload.email,
      emailVerified: payload.email_verified === true,
      name: payload.name,
      picture: payload.picture,
    };
  }
}

function invalidGoogleToken(): AppException {
  return new AppException(
    ErrorCode.INVALID_GOOGLE_TOKEN,
    HttpStatus.UNAUTHORIZED,
    'Invalid Google ID token',
  );
}
