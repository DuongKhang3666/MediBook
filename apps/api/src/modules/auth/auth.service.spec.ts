import { ErrorCode } from '@medibook/shared';
import { Prisma, type User } from '@prisma/client';
import { type AppException } from '../../common/exceptions/app.exception';
import { type RateLimiterService } from '../../common/rate-limit/rate-limiter.service';
import { type PrismaService } from '../../infra/prisma/prisma.service';
import { type AccountEmailsService } from './account-emails.service';
import { AuthService } from './auth.service';
import { type GoogleIdTokenVerifier } from './google-id-token.verifier';
import { type PasswordService } from './password.service';
import { type TokenService } from './token.service';
import { type UserTokensService } from './user-tokens.service';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'u1',
    email: 'patient@medibook.local',
    passwordHash: 'hash',
    role: 'PATIENT',
    fullName: 'Nguyễn Văn A',
    phone: null,
    avatarUrl: null,
    emailVerifiedAt: null,
    isActive: true,
    tokenVersion: 0,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

async function expectCode(promise: Promise<unknown>, code: ErrorCode): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code } satisfies Partial<AppException>);
}

describe('AuthService', () => {
  const meta = { ip: '1.2.3.4', userAgent: 'jest' };
  let prisma: {
    user: { create: jest.Mock; findUnique: jest.Mock; findFirst: jest.Mock; update: jest.Mock };
    $transaction: jest.Mock;
  };
  let passwords: jest.Mocked<Pick<PasswordService, 'hash' | 'verify' | 'verifyDummy'>>;
  let tokens: jest.Mocked<
    Pick<
      TokenService,
      'issueRefreshToken' | 'signAccessToken' | 'rotate' | 'revokeByToken' | 'revokeAllForUser'
    >
  > & {
    accessTtlSeconds: number;
  };
  let google: jest.Mocked<GoogleIdTokenVerifier>;
  let limiter: jest.Mocked<Pick<RateLimiterService, 'consume' | 'reset'>>;
  let userTokens: jest.Mocked<Pick<UserTokensService, 'issue' | 'consume'>>;
  let accountEmails: jest.Mocked<
    Pick<AccountEmailsService, 'sendEmailVerification' | 'sendPasswordReset' | 'trySend'>
  >;
  let service: AuthService;

  beforeEach(() => {
    prisma = {
      user: { create: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
      $transaction: jest.fn(),
    };
    // Interactive transactions run against the same mock.
    prisma.$transaction.mockImplementation((fn: (tx: typeof prisma) => unknown) => fn(prisma));
    passwords = {
      hash: jest.fn().mockResolvedValue('new-hash'),
      verify: jest.fn(),
      verifyDummy: jest.fn().mockResolvedValue(undefined),
    };
    tokens = {
      issueRefreshToken: jest
        .fn()
        .mockResolvedValue({ id: 'rt1', token: 'raw', expiresAt: new Date(Date.now() + 1000) }),
      signAccessToken: jest.fn().mockReturnValue('access'),
      rotate: jest.fn(),
      revokeByToken: jest.fn(),
      revokeAllForUser: jest.fn(),
      accessTtlSeconds: 900,
    };
    google = { verify: jest.fn() } as unknown as jest.Mocked<GoogleIdTokenVerifier>;
    limiter = { consume: jest.fn().mockResolvedValue(undefined), reset: jest.fn() };
    userTokens = { issue: jest.fn(), consume: jest.fn().mockResolvedValue('u1') };
    accountEmails = {
      sendEmailVerification: jest.fn().mockResolvedValue(undefined),
      sendPasswordReset: jest.fn().mockResolvedValue(undefined),
      // Same contract as the real one: swallow enqueue failures.
      trySend: jest.fn(async (_kind: string, send: () => Promise<void>) => {
        await send().catch(() => undefined);
      }),
    };
    service = new AuthService(
      prisma as unknown as PrismaService,
      passwords as unknown as PasswordService,
      tokens as unknown as TokenService,
      google,
      limiter as unknown as RateLimiterService,
      userTokens as unknown as UserTokensService,
      accountEmails as unknown as AccountEmailsService,
    );
  });

  describe('register', () => {
    const input = { email: 'new@medibook.local', password: 'Secret@123', fullName: 'Trần B' };

    it('creates a PATIENT with a hashed password and starts a session', async () => {
      prisma.user.create.mockResolvedValue(makeUser({ id: 'u2', email: input.email }));
      const result = await service.register(input, meta);

      expect(limiter.consume).toHaveBeenCalledWith('register:1.2.3.4', 3, 60);
      const data = prisma.user.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ role: 'PATIENT', passwordHash: 'new-hash' });
      expect(data.passwordHash).not.toBe(input.password);
      expect(result.body).toMatchObject({ accessToken: 'access', expiresIn: 900 });
      expect(result.body.user.email).toBe(input.email);
      expect(result.refresh.token).toBe('raw');
    });

    it('maps a duplicate email to EMAIL_ALREADY_EXISTS', async () => {
      prisma.user.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
      );
      await expectCode(service.register(input, meta), ErrorCode.EMAIL_ALREADY_EXISTS);
    });
  });

  describe('login', () => {
    const input = { email: 'patient@medibook.local', password: 'Secret@123' };

    it('rejects unknown emails after a dummy verify', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expectCode(service.login(input, meta), ErrorCode.INVALID_CREDENTIALS);
      expect(passwords.verifyDummy).toHaveBeenCalled();
    });

    it('rejects Google-only accounts (no password)', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser({ passwordHash: null }));
      await expectCode(service.login(input, meta), ErrorCode.INVALID_CREDENTIALS);
    });

    it('rejects a wrong password', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser());
      passwords.verify.mockResolvedValue(false);
      await expectCode(service.login(input, meta), ErrorCode.INVALID_CREDENTIALS);
      expect(tokens.issueRefreshToken).not.toHaveBeenCalled();
    });

    it('rejects disabled accounts', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser({ isActive: false }));
      passwords.verify.mockResolvedValue(true);
      await expectCode(service.login(input, meta), ErrorCode.ACCOUNT_DISABLED);
    });

    it('issues tokens and resets the limiter on success', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser());
      passwords.verify.mockResolvedValue(true);
      const result = await service.login(input, meta);
      expect(limiter.consume).toHaveBeenCalledWith('login:1.2.3.4:patient@medibook.local', 5, 60);
      expect(limiter.reset).toHaveBeenCalledWith('login:1.2.3.4:patient@medibook.local');
      expect(tokens.issueRefreshToken).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'u1' }),
        meta,
      );
      expect(result.body.user.role).toBe('PATIENT');
    });

    it('does not check credentials once rate limited', async () => {
      limiter.consume.mockRejectedValue(new Error('429'));
      await expect(service.login(input, meta)).rejects.toThrow('429');
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('loginWithGoogle', () => {
    const identity = {
      sub: 'g-123',
      email: 'Someone@Gmail.com',
      emailVerified: true,
      name: 'Lê C',
      picture: 'https://img/p.png',
    };

    it('rejects unverified Google emails', async () => {
      google.verify.mockResolvedValue({ ...identity, emailVerified: false });
      await expectCode(service.loginWithGoogle('tok', meta), ErrorCode.EMAIL_NOT_VERIFIED);
    });

    it('signs in an already linked account', async () => {
      google.verify.mockResolvedValue(identity);
      prisma.user.findFirst.mockResolvedValue(makeUser({ id: 'linked' }));
      const result = await service.loginWithGoogle('tok', meta);
      expect(result.body.user.id).toBe('linked');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('links to an existing local account with the same email', async () => {
      google.verify.mockResolvedValue(identity);
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.findUnique.mockResolvedValue(
        makeUser({ id: 'local', email: 'someone@gmail.com' }),
      );
      prisma.user.update.mockResolvedValue(makeUser({ id: 'local', emailVerifiedAt: new Date() }));
      const result = await service.loginWithGoogle('tok', meta);
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'someone@gmail.com' },
      });
      const updateArgs = prisma.user.update.mock.calls[0][0];
      expect(updateArgs.data).toMatchObject({ passwordHash: null, tokenVersion: { increment: 1 } });
      expect(tokens.revokeAllForUser).toHaveBeenCalledWith('local', prisma);
      expect(updateArgs.data.oauthAccounts.create).toEqual({
        provider: 'google',
        providerAccountId: 'g-123',
      });
      expect(result.body.user.id).toBe('local');
    });

    it('keeps the password of an already verified account when linking', async () => {
      google.verify.mockResolvedValue(identity);
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.findUnique.mockResolvedValue(
        makeUser({ id: 'verified', emailVerifiedAt: new Date() }),
      );
      prisma.user.update.mockResolvedValue(makeUser({ id: 'verified' }));
      await service.loginWithGoogle('tok', meta);
      const data = prisma.user.update.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('passwordHash');
      expect(tokens.revokeAllForUser).not.toHaveBeenCalled();
    });

    it('creates a verified PATIENT for a new Google account', async () => {
      google.verify.mockResolvedValue(identity);
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.create.mockResolvedValue(makeUser({ id: 'new', passwordHash: null }));
      await service.loginWithGoogle('tok', meta);
      const data = prisma.user.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ email: 'someone@gmail.com', role: 'PATIENT', fullName: 'Lê C' });
      expect(data.emailVerifiedAt).toBeInstanceOf(Date);
    });

    it('rejects disabled accounts', async () => {
      google.verify.mockResolvedValue(identity);
      prisma.user.findFirst.mockResolvedValue(makeUser({ isActive: false }));
      await expectCode(service.loginWithGoogle('tok', meta), ErrorCode.ACCOUNT_DISABLED);
    });
  });

  describe('logout', () => {
    it('revokes the chain of the presented refresh token', async () => {
      await service.logout('raw');
      expect(tokens.revokeByToken).toHaveBeenCalledWith('raw');
    });

    it('is a no-op without a cookie', async () => {
      await service.logout(undefined);
      expect(tokens.revokeByToken).not.toHaveBeenCalled();
    });
  });
  describe('account emails', () => {
    it('register queues a verification email but still succeeds when the queue is down', async () => {
      prisma.user.create.mockResolvedValue(makeUser({ id: 'u2' }));
      accountEmails.sendEmailVerification.mockRejectedValue(new Error('redis down'));
      const result = await service.register(
        { email: 'x@medibook.local', password: 'Secret@123', fullName: 'Trần B' },
        meta,
      );
      expect(accountEmails.sendEmailVerification).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'u2' }),
      );
      expect(result.body.accessToken).toBe('access');
    });

    it('forgotPassword resolves the same way for unknown and known emails', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.forgotPassword('nobody@medibook.local', meta)).resolves.toBeUndefined();
      prisma.user.findUnique.mockResolvedValue(makeUser());
      await expect(service.forgotPassword('patient@medibook.local', meta)).resolves.toBeUndefined();
      await new Promise((r) => setImmediate(r));
      expect(accountEmails.sendPasswordReset).toHaveBeenCalledTimes(1);
    });

    it('forgotPassword skips disabled accounts', async () => {
      prisma.user.findUnique.mockResolvedValue(makeUser({ isActive: false }));
      await service.forgotPassword('patient@medibook.local', meta);
      await new Promise((r) => setImmediate(r));
      expect(accountEmails.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('resetPassword sets the hash, bumps tokenVersion, verifies email and revokes sessions', async () => {
      (prisma.user as unknown as { findUniqueOrThrow: jest.Mock }).findUniqueOrThrow = jest
        .fn()
        .mockResolvedValue(makeUser());
      await service.resetPassword({ token: 't'.repeat(43), password: 'NewSecret@1' }, meta);
      expect(userTokens.consume).toHaveBeenCalledWith('t'.repeat(43), 'PASSWORD_RESET', prisma);
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
        passwordHash: 'new-hash',
        tokenVersion: { increment: 1 },
        emailVerifiedAt: expect.any(Date),
      });
      expect(tokens.revokeAllForUser).toHaveBeenCalledWith('u1', prisma);
    });

    it('resendEmailVerification rejects already verified accounts', async () => {
      (prisma.user as unknown as { findUniqueOrThrow: jest.Mock }).findUniqueOrThrow = jest
        .fn()
        .mockResolvedValue(makeUser({ emailVerifiedAt: new Date() }));
      await expectCode(service.resendEmailVerification('u1'), ErrorCode.EMAIL_ALREADY_VERIFIED);
    });
  });
});
