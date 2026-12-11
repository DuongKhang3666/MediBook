import { NotificationType } from '@medibook/shared';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import {
  clearRateLimits,
  createTestApp,
  SEED_ACCOUNTS,
  SEED_PASSWORD,
  type TestContext,
} from './utils/auth-app';

describe('Notifications (e2e)', () => {
  let ctx: TestContext;
  let service: NotificationsService;
  let patient: { token: string; id: string };
  let doctor: { token: string; id: string };
  const created: string[] = [];

  async function login(email: string): Promise<{ token: string; id: string }> {
    const res = await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({ email, password: SEED_PASSWORD })
      .expect(200);
    return { token: res.body.data.accessToken as string, id: res.body.data.user.id as string };
  }

  async function notify(userId: string, title: string): Promise<string> {
    const n = await service.create(userId, {
      dedupeKey: `e2e:${title}:${Date.now()}:${Math.random()}`,
      type: NotificationType.SYSTEM,
      title,
      body: 'Nội dung thử',
      data: { appointmentId: 'appt-x' },
    });
    if (!n) throw new Error('notification was deduplicated');
    created.push(n.id);
    return n.id;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    service = ctx.app.get(NotificationsService);
    await clearRateLimits(ctx.redis);
    patient = await login(SEED_ACCOUNTS.PATIENT);
    doctor = await login(SEED_ACCOUNTS.DOCTOR);
    await ctx.prisma.notification.deleteMany({
      where: { userId: { in: [patient.id, doctor.id] } },
    });
  });

  afterAll(async () => {
    await ctx.prisma.notification.deleteMany({ where: { id: { in: created } } });
    await ctx.app.close();
  });

  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('requires authentication', async () => {
    await ctx.http().get('/api/v1/notifications').expect(401);
  });

  it('lists only my notifications, newest first, with unread filter and count', async () => {
    const first = await notify(patient.id, 'Một');
    await notify(patient.id, 'Hai');
    await notify(doctor.id, 'Của bác sĩ');

    const list = await ctx.http().get('/api/v1/notifications').set(auth(patient.token)).expect(200);
    expect(list.body.data.map((n: { title: string }) => n.title)).toEqual(['Hai', 'Một']);
    expect(list.body.meta).toMatchObject({ page: 1, total: 2 });
    expect(list.body.data[0]).toMatchObject({
      type: 'SYSTEM',
      readAt: null,
      data: { appointmentId: 'appt-x' },
    });

    const count = await ctx
      .http()
      .get('/api/v1/notifications/unread-count')
      .set(auth(patient.token))
      .expect(200);
    expect(count.body.data).toEqual({ count: 2 });

    const read = await ctx
      .http()
      .patch(`/api/v1/notifications/${first}/read`)
      .set(auth(patient.token))
      .expect(200);
    expect(read.body.data.readAt).not.toBeNull();
    // Idempotent.
    await ctx
      .http()
      .patch(`/api/v1/notifications/${first}/read`)
      .set(auth(patient.token))
      .expect(200);

    const unread = await ctx
      .http()
      .get('/api/v1/notifications?unread=true')
      .set(auth(patient.token))
      .expect(200);
    expect(unread.body.data.map((n: { title: string }) => n.title)).toEqual(['Hai']);
  });

  it("returns 404 for someone else's notification", async () => {
    const mine = await notify(doctor.id, 'Riêng tư');
    await ctx
      .http()
      .patch(`/api/v1/notifications/${mine}/read`)
      .set(auth(patient.token))
      .expect(404);
    const n = await ctx.prisma.notification.findUnique({ where: { id: mine } });
    expect(n?.readAt).toBeNull();
  });

  it('marks all read', async () => {
    await notify(patient.id, 'Ba');
    await ctx.http().patch('/api/v1/notifications/read-all').set(auth(patient.token)).expect(204);
    const count = await ctx
      .http()
      .get('/api/v1/notifications/unread-count')
      .set(auth(patient.token))
      .expect(200);
    expect(count.body.data.count).toBe(0);
    // The doctor's are untouched.
    const doc = await ctx
      .http()
      .get('/api/v1/notifications/unread-count')
      .set(auth(doctor.token))
      .expect(200);
    expect(doc.body.data.count).toBeGreaterThan(0);
  });
  it('stores a notification once per dedupe key and user, and does not re-emit', async () => {
    const input = {
      dedupeKey: `e2e-dedupe:${Date.now()}`,
      type: NotificationType.SYSTEM,
      title: 'Trùng',
      body: 'Nội dung thử',
    };
    const first = await service.create(patient.id, input);
    const second = await service.create(patient.id, input);
    const forDoctor = await service.create(doctor.id, input);
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(forDoctor).not.toBeNull();
    created.push(first!.id, forDoctor!.id);
    expect(
      await ctx.prisma.notification.count({ where: { userId: patient.id, title: 'Trùng' } }),
    ).toBe(1);
  });
});
