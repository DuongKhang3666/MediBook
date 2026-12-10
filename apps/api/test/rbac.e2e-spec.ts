/**
 * Permission matrix for auth/users (SYSTEM_DESIGN 10.4, 12.2): every cell has at least
 * one allowed and one denied case. Role-only checks use the test RbacProbeController.
 */
import { ErrorCode, Role } from '@medibook/shared';
import { JwtService } from '@nestjs/jwt';
import {
  clearRateLimits,
  createTestApp,
  SEED_ACCOUNTS,
  SEED_PASSWORD,
  type TestContext,
} from './utils/auth-app';

describe('RBAC (e2e)', () => {
  let ctx: TestContext;
  const tokens = {} as Record<Role, string>;

  beforeAll(async () => {
    ctx = await createTestApp();
    await clearRateLimits(ctx.redis);
    for (const role of [Role.ADMIN, Role.DOCTOR, Role.PATIENT] as const) {
      const res = await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: SEED_ACCOUNTS[role], password: SEED_PASSWORD })
        .expect(200);
      tokens[role] = res.body.data.accessToken;
    }
  });

  afterAll(async () => {
    await clearRateLimits(ctx.redis);
    await ctx.app.close();
  });

  const bearer = (role: Role) => `Bearer ${tokens[role]}`;

  describe('public endpoints need no token', () => {
    it.each([
      ['get', '/api/v1/health', 200],
      ['post', '/api/v1/auth/login', 400],
      ['post', '/api/v1/auth/register', 400],
      ['post', '/api/v1/auth/google', 400],
      ['post', '/api/v1/auth/refresh', 401],
      ['post', '/api/v1/auth/logout', 204],
    ] as const)('%s %s -> %i (not blocked by the guard)', async (method, path, status) => {
      const res = await ctx.http()[method](path).send({});
      expect(res.status).toBe(status);
      if (status === 401) expect(res.body.error.message).toBe('Missing refresh token');
    });
  });

  describe('authenticated endpoints', () => {
    const endpoints = [
      ['get', '/api/v1/users/me'],
      ['patch', '/api/v1/users/me'],
      ['patch', '/api/v1/users/me/password'],
      ['get', '/api/v1/__rbac/authenticated'],
    ] as const;

    it.each(endpoints)('%s %s -> 401 without a token', async (method, path) => {
      const res = await ctx.http()[method](path).send({}).expect(401);
      expect(res.body.error.code).toBe(ErrorCode.UNAUTHORIZED);
    });

    it.each(endpoints)('%s %s -> 401 with a forged token', async (method, path) => {
      const forged = new JwtService({ secret: 'not-the-real-secret-0123456789abcdef' }).sign({
        sub: 'whoever',
        role: Role.ADMIN,
        tv: 0,
      });
      await ctx.http()[method](path).set('Authorization', `Bearer ${forged}`).send({}).expect(401);
    });

    it('rejects alg=none tokens', async () => {
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ sub: 'x', role: 'ADMIN', tv: 0 })).toString(
        'base64url',
      );
      await ctx
        .http()
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${header}.${payload}.`)
        .expect(401);
    });

    it.each([Role.ADMIN, Role.DOCTOR, Role.PATIENT])(
      'GET /users/me returns the caller (%s)',
      async (role) => {
        const res = await ctx
          .http()
          .get('/api/v1/users/me')
          .set('Authorization', bearer(role))
          .expect(200);
        expect(res.body.data).toMatchObject({ email: SEED_ACCOUNTS[role], role });
      },
    );
  });

  describe('role-gated routes (RolesGuard)', () => {
    const matrix: [string, Role[], Role[]][] = [
      ['/api/v1/__rbac/admin', [Role.ADMIN], [Role.DOCTOR, Role.PATIENT]],
      ['/api/v1/__rbac/doctor', [Role.DOCTOR], [Role.ADMIN, Role.PATIENT]],
      ['/api/v1/__rbac/staff', [Role.DOCTOR, Role.ADMIN], [Role.PATIENT]],
    ];

    for (const [path, allowed, denied] of matrix) {
      it.each(allowed)(`${path}: %s allowed`, async (role) => {
        await ctx.http().get(path).set('Authorization', bearer(role)).expect(200);
      });
      it.each(denied)(`${path}: %s denied with 403`, async (role) => {
        const res = await ctx.http().get(path).set('Authorization', bearer(role)).expect(403);
        expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
      });
      it(`${path}: anonymous gets 401`, async () => {
        await ctx.http().get(path).expect(401);
      });
    }

    it('trusts the role in the database, not the token claim', async () => {
      // A PATIENT token re-signed with role=ADMIN but the real secret would still map to the DB role.
      const jwt = ctx.app.get(JwtService);
      const patient = await ctx.prisma.user.findUniqueOrThrow({
        where: { email: SEED_ACCOUNTS.PATIENT },
      });
      const escalated = jwt.sign({ sub: patient.id, role: Role.ADMIN, tv: patient.tokenVersion });
      await ctx
        .http()
        .get('/api/v1/__rbac/admin')
        .set('Authorization', `Bearer ${escalated}`)
        .expect(403);
    });
  });
});
