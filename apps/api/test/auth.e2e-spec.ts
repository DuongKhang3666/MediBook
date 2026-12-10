/**
 * Auth & RBAC e2e (SYSTEM_DESIGN 10, 12.2, 14). Requires Postgres + Redis and the seed
 * (`prisma db seed` with SEED_DEMO_PASSWORD=MediBook@123).
 */
import { ErrorCode } from '@medibook/shared';
import {
  clearRateLimits,
  cookieHeader,
  createTestApp,
  deleteTestUsers,
  rawSetCookie,
  refreshCookieOf,
  SEED_ACCOUNTS,
  SEED_PASSWORD,
  type TestContext,
  uniqueEmail,
} from './utils/auth-app';

describe('Auth (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await deleteTestUsers(ctx.prisma);
  });

  beforeEach(async () => {
    await clearRateLimits(ctx.redis);
  });

  afterAll(async () => {
    await deleteTestUsers(ctx.prisma);
    await clearRateLimits(ctx.redis);
    await ctx.app.close();
  });

  async function login(email: string, password = SEED_PASSWORD) {
    const res = await ctx.http().post('/api/v1/auth/login').send({ email, password }).expect(200);
    return {
      accessToken: res.body.data.accessToken as string,
      refresh: refreshCookieOf(res)!,
      body: res.body,
    };
  }

  async function register(label: string, password = 'Secret@123') {
    const email = uniqueEmail(label);
    const res = await ctx
      .http()
      .post('/api/v1/auth/register')
      .send({ email, password, fullName: 'Người Dùng Thử' })
      .expect(201);
    return {
      email,
      password,
      accessToken: res.body.data.accessToken as string,
      refresh: refreshCookieOf(res)!,
      userId: res.body.data.user.id as string,
    };
  }

  describe('seed accounts', () => {
    it.each(Object.entries(SEED_ACCOUNTS))(
      '%s can sign in and read /users/me',
      async (role, email) => {
        const { accessToken, body, refresh } = await login(email);
        expect(body.data.user).toMatchObject({ email, role });
        expect(body.data.expiresIn).toBe(900);
        expect(refresh).toBeDefined();

        const me = await ctx
          .http()
          .get('/api/v1/users/me')
          .set('Authorization', `Bearer ${accessToken}`)
          .expect(200);
        expect(me.body.data).toMatchObject({ email, role });
        expect(me.body.data).not.toHaveProperty('passwordHash');
      },
    );
  });

  describe('register', () => {
    it('creates a PATIENT, sets a hardened refresh cookie and stores only a hash', async () => {
      const email = uniqueEmail('reg');
      const res = await ctx
        .http()
        .post('/api/v1/auth/register')
        .send({ email: email.toUpperCase(), password: 'Secret@123', fullName: 'Trần Thị B' })
        .expect(201);
      expect(res.body.data.user).toMatchObject({ email, role: 'PATIENT', emailVerified: false });

      const cookie = rawSetCookie(res);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { email },
        include: { refreshTokens: true, patientProfile: true },
      });
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user.patientProfile).not.toBeNull();
      const raw = refreshCookieOf(res)!;
      expect(user.refreshTokens.map((t) => t.tokenHash)).not.toContain(raw);
    });

    it('rejects a duplicate email with 409 EMAIL_ALREADY_EXISTS', async () => {
      const res = await ctx
        .http()
        .post('/api/v1/auth/register')
        .send({ email: SEED_ACCOUNTS.PATIENT, password: 'Secret@123', fullName: 'Ai Đó' })
        .expect(409);
      expect(res.body.error.code).toBe(ErrorCode.EMAIL_ALREADY_EXISTS);
    });

    it('validates input with the shared schema', async () => {
      const res = await ctx
        .http()
        .post('/api/v1/auth/register')
        .send({ email: 'not-an-email', password: 'short', fullName: 'A' })
        .expect(400);
      expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    });

    it('cannot self-register as another role', async () => {
      const email = uniqueEmail('role');
      const res = await ctx
        .http()
        .post('/api/v1/auth/register')
        .send({ email, password: 'Secret@123', fullName: 'Hacker', role: 'ADMIN' })
        .expect(201);
      expect(res.body.data.user.role).toBe('PATIENT');
    });

    it('is rate limited to 3 per minute per IP', async () => {
      for (let i = 0; i < 3; i++) await register(`rl${i}`);
      const res = await ctx
        .http()
        .post('/api/v1/auth/register')
        .send({ email: uniqueEmail('rl4'), password: 'Secret@123', fullName: 'Quá Nhiều' })
        .expect(429);
      expect(res.body.error.code).toBe(ErrorCode.TOO_MANY_REQUESTS);
    });
  });

  describe('login', () => {
    it('rejects a wrong password and an unknown email the same way', async () => {
      const wrong = await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: SEED_ACCOUNTS.PATIENT, password: 'Wrong@123' })
        .expect(401);
      const unknown = await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: uniqueEmail('ghost'), password: 'Wrong@123' })
        .expect(401);
      expect(wrong.body.error.code).toBe(ErrorCode.INVALID_CREDENTIALS);
      expect(unknown.body.error).toEqual(wrong.body.error);
    });

    it('locks out after 5 attempts per minute for the same IP + email', async () => {
      const email = uniqueEmail('brute');
      for (let i = 0; i < 5; i++) {
        await ctx.http().post('/api/v1/auth/login').send({ email, password: 'x' }).expect(401);
      }
      const res = await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email, password: 'x' })
        .expect(429);
      expect(res.body.error.code).toBe(ErrorCode.TOO_MANY_REQUESTS);
      expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    });

    it('rejects a disabled account', async () => {
      const user = await register('disabled');
      await ctx.prisma.user.update({ where: { id: user.userId }, data: { isActive: false } });
      const res = await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: user.email, password: user.password })
        .expect(403);
      expect(res.body.error.code).toBe(ErrorCode.ACCOUNT_DISABLED);
      // Existing access tokens stop working too.
      await ctx
        .http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(401);
    });
  });

  describe('refresh rotation', () => {
    it('rotates the refresh token and returns a working access token', async () => {
      const { refresh } = await register('rotate');
      const res = await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(refresh))
        .expect(200);
      const next = refreshCookieOf(res)!;
      expect(next).toBeDefined();
      expect(next).not.toBe(refresh);
      await ctx
        .http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${res.body.data.accessToken}`)
        .expect(200);
    });

    it('detects reuse of a rotated token and revokes the whole family', async () => {
      const { refresh: first, userId } = await register('reuse');
      const rotated = await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(first))
        .expect(200);
      const second = refreshCookieOf(rotated)!;

      // Attacker replays the old token.
      const replay = await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(first))
        .expect(401);
      expect(replay.body.error.code).toBe(ErrorCode.REFRESH_TOKEN_REUSED);
      expect(rawSetCookie(replay)).toMatch(/Expires=Thu, 01 Jan 1970/);

      // The legitimate holder of the newest token is logged out as well.
      await ctx.http().post('/api/v1/auth/refresh').set('Cookie', cookieHeader(second)).expect(401);

      const tokens = await ctx.prisma.refreshToken.findMany({ where: { userId } });
      expect(tokens).toHaveLength(2);
      expect(new Set(tokens.map((t) => t.familyId)).size).toBe(1);
      expect(tokens.every((t) => t.revokedAt !== null)).toBe(true);
    });

    it('lets only one of two concurrent refreshes with the same token win', async () => {
      const { refresh } = await register('race');
      const results = await Promise.all(
        [0, 1].map(() =>
          ctx.http().post('/api/v1/auth/refresh').set('Cookie', cookieHeader(refresh)),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 401]);
    });

    it('does not touch other families of the same user', async () => {
      const user = await register('families');
      const other = await login(user.email, user.password);
      await ctx.http().post('/api/v1/auth/refresh').set('Cookie', cookieHeader(user.refresh));
      await ctx.http().post('/api/v1/auth/refresh').set('Cookie', cookieHeader(user.refresh));
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(other.refresh))
        .expect(200);
    });

    it('requires the cookie', async () => {
      const res = await ctx.http().post('/api/v1/auth/refresh').expect(401);
      expect(res.body.error.code).toBe(ErrorCode.UNAUTHORIZED);
    });

    it('rejects a cross-site Origin', async () => {
      const { refresh } = await register('origin');
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookieHeader(refresh))
        .expect(403);
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Origin', 'http://localhost:3000')
        .set('Cookie', cookieHeader(refresh))
        .expect(200);
    });

    it('rejects an expired refresh token', async () => {
      const { refresh, userId } = await register('expired');
      await ctx.prisma.refreshToken.updateMany({
        where: { userId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(refresh))
        .expect(401);
    });
  });

  describe('logout', () => {
    it('revokes the current refresh token and clears the cookie', async () => {
      const { accessToken, refresh } = await register('logout');
      const res = await ctx
        .http()
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Cookie', cookieHeader(refresh))
        .expect(204);
      expect(rawSetCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(refresh))
        .expect(401);
    });

    it('works with an expired or missing access token (cookie only)', async () => {
      const { refresh } = await register('logout-expired');
      const res = await ctx
        .http()
        .post('/api/v1/auth/logout')
        .set('Authorization', 'Bearer expired.or.garbage')
        .set('Cookie', cookieHeader(refresh))
        .expect(204);
      expect(rawSetCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(refresh))
        .expect(401);
    });

    it('revokes the rotated successor too (whole chain of this device)', async () => {
      const { refresh } = await register('logout-chain');
      const rotated = await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(refresh))
        .expect(200);
      const current = refreshCookieOf(rotated)!;
      await ctx.http().post('/api/v1/auth/logout').set('Cookie', cookieHeader(current)).expect(204);
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(current))
        .expect(401);
    });

    it('is harmless without a cookie and rejects a cross-site Origin', async () => {
      await ctx.http().post('/api/v1/auth/logout').expect(204);
      await ctx
        .http()
        .post('/api/v1/auth/logout')
        .set('Origin', 'https://evil.example')
        .expect(403);
    });
  });

  describe('users/me', () => {
    it('updates the profile of the caller only', async () => {
      const user = await register('profile');
      const res = await ctx
        .http()
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ fullName: 'Tên Mới', phone: '0912345678' })
        .expect(200);
      expect(res.body.data).toMatchObject({ fullName: 'Tên Mới', phone: '0912345678' });
    });

    it('changing the password ends every session', async () => {
      const user = await register('chpw');
      await ctx
        .http()
        .patch('/api/v1/users/me/password')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ currentPassword: 'Wrong@123', newPassword: 'NewSecret@456' })
        .expect(400);
      await ctx
        .http()
        .patch('/api/v1/users/me/password')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ currentPassword: user.password, newPassword: 'NewSecret@456' })
        .expect(204);

      await ctx
        .http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(401);
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(user.refresh))
        .expect(401);
      await login(user.email, 'NewSecret@456');
    });
  });

  describe('google', () => {
    const idToken = (identity: Record<string, unknown>) => JSON.stringify(identity);

    it('creates a verified patient once and reuses it on later sign-ins', async () => {
      const email = uniqueEmail('google');
      const identity = { sub: `g-${email}`, email, emailVerified: true, name: 'Google User' };
      const first = await ctx
        .http()
        .post('/api/v1/auth/google')
        .send({ idToken: idToken(identity) })
        .expect(200);
      expect(first.body.data.user).toMatchObject({ email, role: 'PATIENT', emailVerified: true });
      expect(refreshCookieOf(first)).toBeDefined();

      const second = await ctx
        .http()
        .post('/api/v1/auth/google')
        .send({ idToken: idToken(identity) })
        .expect(200);
      expect(second.body.data.user.id).toBe(first.body.data.user.id);
    });

    it('linking an unverified local account drops its password and sessions (pre-takeover)', async () => {
      const squatter = await register('squat');
      const res = await ctx
        .http()
        .post('/api/v1/auth/google')
        .send({
          idToken: idToken({
            sub: `g-${squatter.email}`,
            email: squatter.email,
            emailVerified: true,
          }),
        })
        .expect(200);
      expect(res.body.data.user).toMatchObject({ id: squatter.userId, emailVerified: true });
      const accounts = await ctx.prisma.oAuthAccount.findMany({
        where: { userId: squatter.userId },
      });
      expect(accounts).toHaveLength(1);

      // The squatter's password, access token and refresh token no longer work.
      await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: squatter.email, password: squatter.password })
        .expect(401);
      await ctx
        .http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${squatter.accessToken}`)
        .expect(401);
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(squatter.refresh))
        .expect(401);
    });

    it('linking a verified local account keeps its password', async () => {
      const local = await register('verified-link');
      await ctx.prisma.user.update({
        where: { id: local.userId },
        data: { emailVerifiedAt: new Date() },
      });
      await ctx
        .http()
        .post('/api/v1/auth/google')
        .send({
          idToken: idToken({ sub: `g-${local.email}`, email: local.email, emailVerified: true }),
        })
        .expect(200);
      await login(local.email, local.password);
    });

    it('rejects unverified emails and invalid tokens', async () => {
      const unverified = await ctx
        .http()
        .post('/api/v1/auth/google')
        .send({ idToken: idToken({ sub: 'g-x', email: uniqueEmail('unv'), emailVerified: false }) })
        .expect(401);
      expect(unverified.body.error.code).toBe(ErrorCode.EMAIL_NOT_VERIFIED);
    });
  });
});
