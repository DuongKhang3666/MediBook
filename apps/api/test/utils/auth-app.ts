import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@medibook/shared';
import type Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { setupApp } from '../../src/app.setup';
import { Roles } from '../../src/common/decorators/roles.decorator';
import { RATE_LIMIT_PREFIX } from '../../src/common/rate-limit/rate-limiter.service';
import { PrismaService } from '../../src/infra/prisma/prisma.service';
import { REDIS } from '../../src/infra/redis/redis.module';
import {
  type GoogleIdentity,
  GoogleIdTokenVerifier,
} from '../../src/modules/auth/google-id-token.verifier';
import { REFRESH_COOKIE } from '../../src/modules/auth/auth.controller';
import {
  EmailQueueService,
  type SendEmailJobData,
} from '../../src/modules/notifications/email-queue.service';

export const SEED_PASSWORD = 'MediBook@123';
export const SEED_ACCOUNTS = {
  ADMIN: 'admin@medibook.local',
  DOCTOR: 'doctor1@medibook.local',
  PATIENT: 'patient1@medibook.local',
} as const;
/** Every user created by e2e tests uses this domain so afterAll can clean up. */
export const TEST_EMAIL_DOMAIN = 'e2e.medibook.test';

/** Test-only endpoints exercising RolesGuard wiring (SYSTEM_DESIGN 10.4). */
@Controller('__rbac')
export class RbacProbeController {
  @Get('authenticated')
  any(): { ok: true } {
    return { ok: true };
  }

  @Get('admin')
  @Roles(Role.ADMIN)
  admin(): { ok: true } {
    return { ok: true };
  }

  @Get('doctor')
  @Roles(Role.DOCTOR)
  doctor(): { ok: true } {
    return { ok: true };
  }

  @Get('staff')
  @Roles(Role.DOCTOR, Role.ADMIN)
  staff(): { ok: true } {
    return { ok: true };
  }
}

/** Fake Google verifier: the "ID token" is a JSON-encoded GoogleIdentity, "bad" is rejected. */
export class FakeGoogleVerifier extends GoogleIdTokenVerifier {
  verify(idToken: string): Promise<GoogleIdentity> {
    try {
      return Promise.resolve(JSON.parse(idToken) as GoogleIdentity);
    } catch {
      return Promise.reject(new Error('bad token'));
    }
  }
}

/** Captures queued emails instead of pushing jobs to Redis. */
export class CapturingEmailQueue {
  readonly sent: SendEmailJobData[] = [];

  enqueue(data: SendEmailJobData): Promise<void> {
    this.sent.push(data);
    return Promise.resolve();
  }

  /** Waits for fire-and-forget enqueues (e.g. forgot-password) to land. */
  async waitFor(predicate: (m: SendEmailJobData) => boolean, timeoutMs = 2000) {
    const started = Date.now();
    for (;;) {
      const found = this.sent.find(predicate);
      if (found) return found;
      if (Date.now() - started > timeoutMs) throw new Error('Expected email was not queued');
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

/** Extracts the `token` query param from the link in a queued email. */
export function tokenFromEmail(mail: SendEmailJobData): string {
  const props = mail.props as Record<string, unknown>;
  const url = Object.values(props).find((v) => typeof v === 'string' && v.includes('token='));
  const token = new URL(String(url)).searchParams.get('token');
  if (!token) throw new Error('No token in email');
  return token;
}

export interface TestContext {
  app: INestApplication;
  emails: CapturingEmailQueue;
  prisma: PrismaService;
  redis: Redis;
  http: () => ReturnType<typeof request>;
}

export async function createTestApp(): Promise<TestContext> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [RbacProbeController],
  })
    .overrideProvider(GoogleIdTokenVerifier)
    .useClass(FakeGoogleVerifier)
    .overrideProvider(EmailQueueService)
    .useValue(new CapturingEmailQueue())
    .compile();
  // Same as main.ts: keep req.rawBody for webhook signature checks.
  const app = moduleRef.createNestApplication({ rawBody: true });
  setupApp(app);
  await app.init();
  return {
    app,
    emails: app.get<CapturingEmailQueue>(EmailQueueService),
    prisma: app.get(PrismaService),
    redis: app.get<Redis>(REDIS),
    http: () => request(app.getHttpServer()),
  };
}

export async function clearRateLimits(redis: Redis): Promise<void> {
  const keys = await redis.keys(`${RATE_LIMIT_PREFIX}*`);
  if (keys.length > 0) await redis.del(...keys);
}

export async function deleteTestUsers(prisma: PrismaService): Promise<void> {
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${TEST_EMAIL_DOMAIN}` } } });
}

export function uniqueEmail(label: string): string {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@${TEST_EMAIL_DOMAIN}`;
}

/** Extracts the raw refresh token value from a response's Set-Cookie header. */
export function refreshCookieOf(res: request.Response): string | undefined {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = header?.find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  const value = cookie?.split(';')[0]?.slice(REFRESH_COOKIE.length + 1);
  return value ? decodeURIComponent(value) : undefined;
}

export function rawSetCookie(res: request.Response): string {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.find((c) => c.startsWith(`${REFRESH_COOKIE}=`)) ?? '';
}

export function cookieHeader(token: string): string {
  return `${REFRESH_COOKIE}=${encodeURIComponent(token)}`;
}
