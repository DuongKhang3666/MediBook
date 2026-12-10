import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AcceptInviteInput,
  type AuthResponse,
  ErrorCode,
  type LoginInput,
  type RegisterInput,
  type ResetPasswordInput,
  Role,
} from '@medibook/shared';
import { Prisma, type User, UserTokenType } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { RateLimiterService } from '../../common/rate-limit/rate-limiter.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { toAuthUser } from '../users/user.mapper';
import { AccountEmailsService } from './account-emails.service';
import { GoogleIdTokenVerifier } from './google-id-token.verifier';
import { PasswordService } from './password.service';
import { type ClientMeta, type IssuedRefreshToken, TokenService } from './token.service';
import { UserTokensService } from './user-tokens.service';

export interface AuthResult {
  body: AuthResponse;
  refresh: IssuedRefreshToken;
}

const GOOGLE_PROVIDER = 'google';

/** SYSTEM_DESIGN 14: login 5/min per (IP + email), register 3/min per IP. */
export const LOGIN_LIMIT = { limit: 5, windowSeconds: 60 } as const;
export const REGISTER_LIMIT = { limit: 3, windowSeconds: 60 } as const;
/** Email-sending endpoints: keep mail volume and enumeration attempts low. */
export const RESEND_VERIFICATION_LIMIT = { limit: 3, windowSeconds: 15 * 60 } as const;
export const FORGOT_PASSWORD_IP_LIMIT = { limit: 5, windowSeconds: 15 * 60 } as const;
export const FORGOT_PASSWORD_EMAIL_LIMIT = { limit: 3, windowSeconds: 15 * 60 } as const;
/** Token-consuming endpoints (tokens are 256-bit, this only bounds abuse). */
export const TOKEN_SUBMIT_LIMIT = { limit: 10, windowSeconds: 15 * 60 } as const;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly google: GoogleIdTokenVerifier,
    private readonly rateLimiter: RateLimiterService,
    private readonly userTokens: UserTokensService,
    private readonly accountEmails: AccountEmailsService,
  ) {}

  /**
   * Self-registration creates PATIENT accounts only (doctors are invited by an admin).
   * A verification email is queued; the account can sign in with `emailVerified: false`.
   */
  async register(input: RegisterInput, meta: ClientMeta): Promise<AuthResult> {
    await this.rateLimiter.consume(
      `register:${meta.ip ?? 'unknown'}`,
      REGISTER_LIMIT.limit,
      REGISTER_LIMIT.windowSeconds,
    );
    const passwordHash = await this.passwords.hash(input.password);
    let user: User;
    try {
      user = await this.prisma.user.create({
        data: {
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          phone: input.phone,
          role: Role.PATIENT,
          patientProfile: { create: {} },
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppException(
          ErrorCode.EMAIL_ALREADY_EXISTS,
          HttpStatus.CONFLICT,
          'Email is already registered',
        );
      }
      throw err;
    }
    const created = user;
    await this.accountEmails.trySend('verify-email', () =>
      this.accountEmails.sendEmailVerification(created),
    );
    return this.startSession(user, meta);
  }

  async resendEmailVerification(userId: string): Promise<void> {
    await this.rateLimiter.consume(
      `verify-resend:${userId}`,
      RESEND_VERIFICATION_LIMIT.limit,
      RESEND_VERIFICATION_LIMIT.windowSeconds,
    );
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.emailVerifiedAt) {
      throw new AppException(
        ErrorCode.EMAIL_ALREADY_VERIFIED,
        HttpStatus.CONFLICT,
        'Email is already verified',
      );
    }
    await this.accountEmails.sendEmailVerification(user);
  }

  /**
   * Requires the account's own session, not just the link: otherwise someone who
   * registered a victim's email could get it "verified" by the victim clicking the link,
   * which would defeat the Google-link pre-takeover defence in loginWithGoogle.
   */
  async verifyEmail(userId: string, token: string, meta: ClientMeta): Promise<void> {
    await this.limitTokenSubmit(meta);
    await this.prisma.$transaction(async (tx) => {
      await this.userTokens.consume(token, UserTokenType.EMAIL_VERIFY, tx, userId);
      // Keep the first verification time if the user was verified another way meanwhile.
      await tx.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
    });
  }

  /**
   * Always succeeds from the caller's view so the response does not reveal whether the
   * email is registered. The email is queued without awaiting to keep timing uniform.
   */
  async forgotPassword(email: string, meta: ClientMeta): Promise<void> {
    await this.rateLimiter.consume(
      `forgot-ip:${meta.ip ?? 'unknown'}`,
      FORGOT_PASSWORD_IP_LIMIT.limit,
      FORGOT_PASSWORD_IP_LIMIT.windowSeconds,
    );
    await this.rateLimiter.consume(
      `forgot-email:${email}`,
      FORGOT_PASSWORD_EMAIL_LIMIT.limit,
      FORGOT_PASSWORD_EMAIL_LIMIT.windowSeconds,
    );
    void this.accountEmails.trySend('reset-password', async () => {
      const user = await this.prisma.user.findUnique({ where: { email } });
      if (user?.isActive) await this.accountEmails.sendPasswordReset(user);
    });
  }

  /** Sets a new password, proves email ownership and signs out every device. */
  async resetPassword(input: ResetPasswordInput, meta: ClientMeta): Promise<void> {
    await this.limitTokenSubmit(meta);
    const passwordHash = await this.passwords.hash(input.password);
    await this.prisma.$transaction(async (tx) => {
      const userId = await this.userTokens.consume(input.token, UserTokenType.PASSWORD_RESET, tx);
      await this.setPasswordAndVerify(tx, userId, passwordHash);
    });
  }

  /** Invited doctor sets the first password (SYSTEM_DESIGN 10.4). */
  async acceptInvite(input: AcceptInviteInput, meta: ClientMeta): Promise<void> {
    await this.limitTokenSubmit(meta);
    const passwordHash = await this.passwords.hash(input.password);
    await this.prisma.$transaction(async (tx) => {
      const userId = await this.userTokens.consume(input.token, UserTokenType.INVITE, tx);
      await this.setPasswordAndVerify(tx, userId, passwordHash);
    });
  }

  /** Shared by reset and invite: new password, email proven, every old session ended. */
  private async setPasswordAndVerify(
    tx: Prisma.TransactionClient,
    userId: string,
    passwordHash: string,
  ): Promise<void> {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    // Throwing rolls back the transaction, so the token stays unused.
    if (!user.isActive) throw accountDisabled();
    await tx.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        // The link arrived in the inbox, which proves ownership of the email.
        emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
        tokenVersion: { increment: 1 },
      },
    });
    await this.tokens.revokeAllForUser(userId, tx);
  }

  private limitTokenSubmit(meta: ClientMeta): Promise<void> {
    return this.rateLimiter.consume(
      `token-submit:${meta.ip ?? 'unknown'}`,
      TOKEN_SUBMIT_LIMIT.limit,
      TOKEN_SUBMIT_LIMIT.windowSeconds,
    );
  }

  async login(input: LoginInput, meta: ClientMeta): Promise<AuthResult> {
    const limiterKey = `login:${meta.ip ?? 'unknown'}:${input.email}`;
    await this.rateLimiter.consume(limiterKey, LOGIN_LIMIT.limit, LOGIN_LIMIT.windowSeconds);

    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user?.passwordHash) {
      await this.passwords.verifyDummy(input.password);
      throw invalidCredentials();
    }
    if (!(await this.passwords.verify(user.passwordHash, input.password))) {
      throw invalidCredentials();
    }
    if (!user.isActive) throw accountDisabled();

    await this.rateLimiter.reset(limiterKey);
    return this.startSession(user, meta);
  }

  /** SYSTEM_DESIGN 10.3: verify ID token, then find by Google `sub`, link by email, or create. */
  async loginWithGoogle(idToken: string, meta: ClientMeta): Promise<AuthResult> {
    const identity = await this.google.verify(idToken);
    if (!identity.emailVerified) {
      throw new AppException(
        ErrorCode.EMAIL_NOT_VERIFIED,
        HttpStatus.UNAUTHORIZED,
        'Google email is not verified',
      );
    }
    const email = identity.email.trim().toLowerCase();

    const findLinked = () =>
      this.prisma.user.findFirst({
        where: {
          oauthAccounts: {
            some: { provider: GOOGLE_PROVIDER, providerAccountId: identity.sub },
          },
        },
      });

    let user = await findLinked();
    if (!user) {
      try {
        user = await this.prisma.$transaction(async (tx) => {
          const existing = await tx.user.findUnique({ where: { email } });
          if (existing) {
            // Pre-account takeover defence: an unverified local account may have been
            // registered by someone else with this email. Google has now proven ownership,
            // so drop that password and end every session opened with it.
            const unverified = existing.emailVerifiedAt === null;
            if (unverified) await this.tokens.revokeAllForUser(existing.id, tx);
            return tx.user.update({
              where: { id: existing.id },
              data: {
                emailVerifiedAt: existing.emailVerifiedAt ?? new Date(),
                avatarUrl: existing.avatarUrl ?? identity.picture,
                ...(unverified && { passwordHash: null, tokenVersion: { increment: 1 } }),
                oauthAccounts: {
                  create: { provider: GOOGLE_PROVIDER, providerAccountId: identity.sub },
                },
              },
            });
          }
          return tx.user.create({
            data: {
              email,
              fullName: identity.name?.trim() || email.split('@')[0] || email,
              role: Role.PATIENT,
              emailVerifiedAt: new Date(),
              avatarUrl: identity.picture,
              patientProfile: { create: {} },
              oauthAccounts: {
                create: { provider: GOOGLE_PROVIDER, providerAccountId: identity.sub },
              },
            },
          });
        });
      } catch (err) {
        // Concurrent first sign-in with the same Google account: the other request won.
        if (!isUniqueViolation(err)) throw err;
        user = await findLinked();
        if (!user) throw err;
      }
    }
    if (!user.isActive) throw accountDisabled();
    return this.startSession(user, meta);
  }

  async refresh(refreshToken: string, meta: ClientMeta): Promise<AuthResult> {
    const { user, refresh } = await this.tokens.rotate(refreshToken, meta);
    return { body: this.buildResponse(user), refresh };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken) await this.tokens.revokeByToken(refreshToken);
  }

  private async startSession(user: User, meta: ClientMeta): Promise<AuthResult> {
    const refresh = await this.tokens.issueRefreshToken(user, meta);
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return { body: this.buildResponse(user), refresh };
  }

  private buildResponse(user: User): AuthResponse {
    return {
      accessToken: this.tokens.signAccessToken(user),
      expiresIn: this.tokens.accessTtlSeconds,
      user: toAuthUser(user),
    };
  }
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function invalidCredentials(): AppException {
  return new AppException(
    ErrorCode.INVALID_CREDENTIALS,
    HttpStatus.UNAUTHORIZED,
    'Invalid email or password',
  );
}

function accountDisabled(): AppException {
  return new AppException(ErrorCode.ACCOUNT_DISABLED, HttpStatus.FORBIDDEN, 'Account disabled');
}
