/**
 * Email-based account flows (SYSTEM_DESIGN 9.3, 10.4, 12.2): verify email, forgot/reset
 * password, doctor invite. Emails are captured instead of queued.
 */
import { ErrorCode, Role } from '@medibook/shared';
import { AccountEmailsService } from '../src/modules/auth/account-emails.service';
import { hashToken } from '../src/modules/auth/user-tokens.service';
import {
  clearRateLimits,
  cookieHeader,
  createTestApp,
  deleteTestUsers,
  refreshCookieOf,
  type TestContext,
  tokenFromEmail,
  uniqueEmail,
} from './utils/auth-app';

describe('Account emails (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await deleteTestUsers(ctx.prisma);
  });

  beforeEach(async () => {
    await clearRateLimits(ctx.redis);
    ctx.emails.sent.length = 0;
  });

  afterAll(async () => {
    await deleteTestUsers(ctx.prisma);
    await clearRateLimits(ctx.redis);
    await ctx.app.close();
  });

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
    };
  }

  const post = (path: string, body: object) => ctx.http().post(`/api/v1/auth/${path}`).send(body);
  const verify = (accessToken: string, token: string) =>
    ctx
      .http()
      .post('/api/v1/auth/verify-email')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ token });

  describe('verify email', () => {
    it('register queues a link that verifies the account exactly once', async () => {
      const user = await register('verify');
      const mail = await ctx.emails.waitFor((m) => m.to === user.email);
      expect(mail.template).toBe('verify-email');
      const token = tokenFromEmail(mail);

      await verify(user.accessToken, token).expect(204);
      const me = await ctx
        .http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(200);
      expect(me.body.data.emailVerified).toBe(true);

      const again = await verify(user.accessToken, token).expect(400);
      expect(again.body.error.code).toBe(ErrorCode.TOKEN_INVALID_OR_EXPIRED);
    });

    it('requires the owner to be signed in: the link alone verifies nothing', async () => {
      const owner = await register('owner');
      const other = await register('other');
      const token = tokenFromEmail(await ctx.emails.waitFor((m) => m.to === owner.email));

      await post('verify-email', { token }).expect(401);
      const res = await verify(other.accessToken, token).expect(400);
      expect(res.body.error.code).toBe(ErrorCode.TOKEN_INVALID_OR_EXPIRED);
      // Not burnt by the wrong account: the owner can still use it.
      await verify(owner.accessToken, token).expect(204);
    });

    it('pre-registered victim email cannot be verified by the victim clicking the link', async () => {
      // Attacker registers the victim's address with their own password.
      const attacker = await register('victim');
      const token = tokenFromEmail(await ctx.emails.waitFor((m) => m.to === attacker.email));
      // The victim (not signed in to that account) opens the link: nothing happens.
      await post('verify-email', { token }).expect(401);

      // Victim signs in with Google: the attacker's password and sessions are wiped.
      const google = await post('google', {
        idToken: JSON.stringify({
          sub: `g-${Date.now()}`,
          email: attacker.email,
          emailVerified: true,
        }),
      }).expect(200);
      expect(google.body.data.user.emailVerified).toBe(true);
      await post('login', { email: attacker.email, password: attacker.password }).expect(401);
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(attacker.refresh))
        .expect(401);
    });

    it('resend replaces the previous link and is refused once verified', async () => {
      const user = await register('resend');
      const first = tokenFromEmail(await ctx.emails.waitFor((m) => m.to === user.email));
      const auth = { Authorization: `Bearer ${user.accessToken}` };

      await ctx.http().post('/api/v1/auth/verify-email/resend').set(auth).expect(204);
      const mails = ctx.emails.sent.filter((m) => m.to === user.email);
      expect(mails).toHaveLength(2);
      const second = tokenFromEmail(mails[1]!);

      await verify(user.accessToken, first).expect(400);
      await verify(user.accessToken, second).expect(204);

      const res = await ctx.http().post('/api/v1/auth/verify-email/resend').set(auth).expect(409);
      expect(res.body.error.code).toBe(ErrorCode.EMAIL_ALREADY_VERIFIED);
    });

    it('resend requires authentication', async () => {
      await ctx.http().post('/api/v1/auth/verify-email/resend').expect(401);
    });

    it('rejects expired tokens', async () => {
      const user = await register('expired');
      const token = tokenFromEmail(await ctx.emails.waitFor((m) => m.to === user.email));
      await ctx.prisma.userToken.update({
        where: { tokenHash: hashToken(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const res = await verify(user.accessToken, token).expect(400);
      expect(res.body.error.code).toBe(ErrorCode.TOKEN_INVALID_OR_EXPIRED);
    });

    it('validates the token format', async () => {
      const user = await register('format');
      const res = await verify(user.accessToken, 'x').expect(400);
      expect(res.body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    });
  });

  describe('forgot / reset password', () => {
    it('answers 204 for unknown emails without sending anything', async () => {
      await post('forgot-password', { email: uniqueEmail('ghost') }).expect(204);
      await new Promise((r) => setTimeout(r, 100));
      expect(ctx.emails.sent).toHaveLength(0);
    });

    it('resets the password, signs out every device and burns the token', async () => {
      const user = await register('reset');
      await post('forgot-password', { email: user.email.toUpperCase() }).expect(204);
      const mail = await ctx.emails.waitFor((m) => m.template === 'reset-password');
      expect(mail.to).toBe(user.email);
      const token = tokenFromEmail(mail);

      await post('reset-password', { token, password: 'BrandNew@456' }).expect(204);

      // Old refresh token and old access token are dead (tokenVersion bumped).
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader(user.refresh))
        .expect(401);
      await ctx
        .http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(401);

      await post('login', { email: user.email, password: user.password }).expect(401);
      const login = await post('login', { email: user.email, password: 'BrandNew@456' }).expect(
        200,
      );
      expect(login.body.data.user.emailVerified).toBe(true);

      const reuse = await post('reset-password', { token, password: 'Another@789' }).expect(400);
      expect(reuse.body.error.code).toBe(ErrorCode.TOKEN_INVALID_OR_EXPIRED);
    });

    it('rate limits repeated requests for the same email', async () => {
      const email = uniqueEmail('flood');
      for (let i = 0; i < 3; i++) await post('forgot-password', { email }).expect(204);
      const res = await post('forgot-password', { email }).expect(429);
      expect(res.body.error.code).toBe(ErrorCode.TOO_MANY_REQUESTS);
    });

    it('refuses disabled accounts and keeps the link unused', async () => {
      const user = await register('disabled');
      await post('forgot-password', { email: user.email }).expect(204);
      const token = tokenFromEmail(
        await ctx.emails.waitFor((m) => m.template === 'reset-password' && m.to === user.email),
      );
      await ctx.prisma.user.update({ where: { email: user.email }, data: { isActive: false } });
      const res = await post('reset-password', { token, password: 'BrandNew@456' }).expect(403);
      expect(res.body.error.code).toBe(ErrorCode.ACCOUNT_DISABLED);

      await ctx.prisma.user.update({ where: { email: user.email }, data: { isActive: true } });
      await post('reset-password', { token, password: 'BrandNew@456' }).expect(204);
    });

    it('changing the password voids a pending reset link', async () => {
      const user = await register('change');
      await post('forgot-password', { email: user.email }).expect(204);
      const token = tokenFromEmail(
        await ctx.emails.waitFor((m) => m.template === 'reset-password' && m.to === user.email),
      );
      await ctx
        .http()
        .patch('/api/v1/users/me/password')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ currentPassword: user.password, newPassword: 'Changed@123' })
        .expect(204);
      await post('reset-password', { token, password: 'Hijack@123' }).expect(400);
    });

    it('a verify-email token cannot be used to reset a password', async () => {
      const user = await register('crosstype');
      const token = tokenFromEmail(await ctx.emails.waitFor((m) => m.to === user.email));
      await post('reset-password', { token, password: 'Hijack@123' }).expect(400);
    });
  });

  describe('doctor invite', () => {
    it('invited doctor sets a first password once and can sign in', async () => {
      const email = uniqueEmail('doctor');
      const doctor = await ctx.prisma.user.create({
        data: { email, fullName: 'BS Thử Nghiệm', role: Role.DOCTOR },
      });
      await ctx.app.get(AccountEmailsService).sendDoctorInvite(doctor);
      const mail = await ctx.emails.waitFor((m) => m.to === email);
      expect(mail.template).toBe('doctor-invite');
      const token = tokenFromEmail(mail);

      await post('accept-invite', { token, password: 'Doctor@123' }).expect(204);
      const login = await post('login', { email, password: 'Doctor@123' }).expect(200);
      expect(login.body.data.user).toMatchObject({ role: Role.DOCTOR, emailVerified: true });

      await post('accept-invite', { token, password: 'Doctor@456' }).expect(400);
    });
  });
});
