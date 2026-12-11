/**
 * DEMO gateway (NEXT_STEPS P0-2) against the dev Postgres + Redis: pay link, simulate endpoint,
 * the signed callback through the shared IPN path, refund and reconciliation. Only DEMO is
 * configured here (test secret from test/setup-env.js); outbound HTTP is disabled.
 */
import './slots/worker-off';
import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@medibook/shared';
import { type Queue } from 'bullmq';
import { fromZonedTime } from 'date-fns-tz';
import type Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { expireHoldJobId, QueueName, refundJobId } from '../src/infra/queue/queue.constants';
import { REDIS } from '../src/infra/redis/redis.module';
import { TokenService } from '../src/modules/auth/token.service';
import { patientHoldKey } from '../src/modules/booking/booking-ids';
import { HTTP_FETCH } from '../src/modules/payments/http-fetch';
import { PaymentReconcileService } from '../src/modules/payments/payment-reconcile.service';
import { PaymentRefundsService } from '../src/modules/payments/payment-refunds.service';
import { PaymentWebhooksService } from '../src/modules/payments/payment-webhooks.service';
import { DemoGateway, demoTxnKey } from '../src/modules/payments/providers/demo/demo-gateway';
import { signCallback, signPayLink } from '../src/modules/payments/providers/demo/demo-signing';
import { DEMO_CONFIG, type DemoConfig } from '../src/modules/payments/providers/demo/demo.config';
import { MOMO_CONFIG } from '../src/modules/payments/providers/momo/momo.config';
import { STRIPE_CONFIG } from '../src/modules/payments/providers/stripe/stripe.config';
import { VNPAY_CONFIG } from '../src/modules/payments/providers/vnpay/vnpay.config';
import { addDays, clinicDateOf } from '../src/modules/slots/slot-computation';
import { slotHoldKey } from '../src/modules/slots/slot-hold';
import { deleteTestUsers, TEST_EMAIL_DOMAIN, uniqueEmail } from './utils/auth-app';

const TZ = 'Asia/Ho_Chi_Minh';
const SUITE_START = new Date();
const FEE = 320_000;
/** Six days ahead: clear of the other suites' days, > 24h so cancellations refund 100%. */
const D = addDays(clinicDateOf(new Date(), TZ), 6);
const local = (hhmm: string): Date => fromZonedTime(`${D}T${hhmm}:00`, TZ);

interface TestUser {
  userId: string;
  token: string;
}

interface DemoSetup {
  appointmentId: string;
  slotId: string;
  paymentId: string;
  txnRef: string;
  payUrl: URL;
  sig: string;
}

describe('Payments + DEMO gateway (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let bookingQueue: Queue;
  let paymentQueue: Queue;
  let tokens: TokenService;
  let refunds: PaymentRefundsService;
  let reconcile: PaymentReconcileService;
  let webhooks: PaymentWebhooksService;
  let gateway: DemoGateway;
  let demo: DemoConfig;
  let doctorId: string;
  let doctor: TestUser;
  let patients: TestUser[];
  let nextMinute = 0;
  const txnRefs: string[] = [];
  const outboundCalls: string[] = [];

  const http = () => request(app.getHttpServer());
  const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

  async function createUser(role: Role, label: string): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        email: uniqueEmail(label),
        fullName: `E2E ${label}`,
        role,
        emailVerifiedAt: new Date(),
        ...(role === Role.PATIENT ? { patientProfile: { create: {} } } : {}),
      },
      select: { id: true, role: true, tokenVersion: true },
    });
    return { userId: user.id, token: tokens.signAccessToken(user) };
  }

  async function newSlot() {
    const startAt = new Date(local('06:00').getTime() + nextMinute * 60_000);
    nextMinute += 30;
    return prisma.slot.create({
      data: { doctorId, startAt, endAt: new Date(startAt.getTime() + 30 * 60_000) },
      select: { id: true },
    });
  }

  async function hold(p: TestUser, slotId: string): Promise<string> {
    const res = await http().post('/api/v1/appointments/hold').set(auth(p)).send({ slotId });
    expect(res.status).toBe(201);
    return (res.body as { data: { appointmentId: string } }).data.appointmentId;
  }

  async function pay(p: TestUser, appointmentId: string, slotId: string): Promise<DemoSetup> {
    const res = await http()
      .post('/api/v1/payments')
      .set(auth(p))
      .send({ appointmentId, provider: 'DEMO' });
    expect(res.status).toBe(201);
    const data = (res.body as { data: { paymentId: string; payUrl: string } }).data;
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: data.paymentId } });
    txnRefs.push(row.txnRef);
    const payUrl = new URL(data.payUrl);
    return {
      appointmentId,
      slotId,
      paymentId: row.id,
      txnRef: row.txnRef,
      payUrl,
      sig: payUrl.searchParams.get('sig') ?? '',
    };
  }

  async function holdAndPay(p: TestUser): Promise<DemoSetup> {
    const slot = await newSlot();
    return pay(p, await hold(p, slot.id), slot.id);
  }

  function simulate(p: TestUser, s: DemoSetup, outcome: string, sig = s.sig) {
    return http()
      .post('/api/v1/payments/demo/simulate')
      .set(auth(p))
      .send({ txnRef: s.txnRef, outcome, sig });
  }

  const paymentRow = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });
  const apptStatus = async (id: string) =>
    (await prisma.appointment.findUniqueOrThrow({ where: { id }, select: { status: true } }))
      .status;
  const slotStatus = async (id: string) =>
    (await prisma.slot.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
  const eventsFor = (txnRef: string) =>
    prisma.webhookEvent.findMany({
      where: { provider: 'DEMO', eventKey: { startsWith: txnRef } },
    });

  beforeAll(async () => {
    const failingFetch = (input: unknown) => {
      outboundCalls.push(String(input));
      return Promise.reject(new Error('outbound HTTP is disabled in e2e'));
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(VNPAY_CONFIG)
      .useValue(null)
      .overrideProvider(MOMO_CONFIG)
      .useValue(null)
      .overrideProvider(STRIPE_CONFIG)
      .useValue(null)
      .overrideProvider(HTTP_FETCH)
      .useValue(failingFetch)
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    redis = app.get<Redis>(REDIS);
    bookingQueue = app.get<Queue>(getQueueToken(QueueName.BOOKING));
    paymentQueue = app.get<Queue>(getQueueToken(QueueName.PAYMENT));
    tokens = app.get(TokenService);
    refunds = app.get(PaymentRefundsService);
    reconcile = app.get(PaymentReconcileService);
    webhooks = app.get(PaymentWebhooksService);
    gateway = app.get(DemoGateway);
    const config = app.get<DemoConfig | null>(DEMO_CONFIG);
    if (!config) throw new Error('DEMO must be enabled for this suite (test/setup-env.js)');
    demo = config;

    await cleanup();
    const specialty = await prisma.specialty.findFirstOrThrow({ select: { id: true } });
    const doctorUser = await prisma.user.create({
      data: {
        email: uniqueEmail('demo-doctor'),
        fullName: 'BS Kiểm Thử Cổng DEMO',
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: { create: { specialtyId: specialty.id, title: 'BS', consultationFee: FEE } },
      },
      select: { id: true, role: true, tokenVersion: true, doctorProfile: { select: { id: true } } },
    });
    doctorId = doctorUser.doctorProfile!.id;
    doctor = { userId: doctorUser.id, token: tokens.signAccessToken(doctorUser) };
    patients = await Promise.all(
      Array.from({ length: 8 }, (_, i) => createUser(Role.PATIENT, `demo-p${i}`)),
    );
  });

  afterAll(async () => {
    if (prisma) await cleanup();
    if (app) await app.close();
    expect(outboundCalls).toEqual([]);
  });

  async function cleanup(): Promise<void> {
    const testEmail = { endsWith: `@${TEST_EMAIL_DOMAIN}` };
    const appts = await prisma.appointment.findMany({
      where: {
        OR: [
          { patient: { user: { email: testEmail } } },
          { doctor: { user: { email: testEmail } } },
        ],
      },
      select: { id: true, payments: { select: { id: true, txnRef: true } } },
    });
    const payments = appts.flatMap((a) => a.payments);
    await Promise.all([
      ...appts.map((a) => bookingQueue.remove(expireHoldJobId(a.id)).catch(() => 0)),
      ...payments.map((p) => paymentQueue.remove(refundJobId(p.id)).catch(() => 0)),
    ]);
    const slots = await prisma.slot.findMany({
      where: { doctor: { user: { email: testEmail } } },
      select: { id: true },
    });
    const users = await prisma.user.findMany({ where: { email: testEmail }, select: { id: true } });
    const refs = [...new Set([...txnRefs, ...payments.map((p) => p.txnRef)])];
    const keys = [
      ...slots.map((s) => slotHoldKey(s.id)),
      ...users.map((u) => patientHoldKey(u.id)),
      ...refs.map(demoTxnKey),
    ];
    if (keys.length > 0) await redis.del(...keys);
    await prisma.webhookEvent.deleteMany({
      where: {
        provider: 'DEMO',
        OR: [
          ...refs.map((r) => ({ eventKey: { startsWith: r } })),
          { createdAt: { gte: SUITE_START } },
        ],
      },
    });
    await prisma.payment.deleteMany({ where: { appointmentId: { in: appts.map((a) => a.id) } } });
    await prisma.appointment.deleteMany({ where: { id: { in: appts.map((a) => a.id) } } });
    await deleteTestUsers(prisma);
  }

  it('GET /payments/providers lists DEMO when enabled', async () => {
    const res = await http().get('/api/v1/payments/providers');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { providers: ['DEMO'] } });
  });

  it('POST /payments (DEMO): signed /demo-gateway link and a PENDING gateway transaction', async () => {
    const s = await holdAndPay(patients[0]!);
    const row = await paymentRow(s.paymentId);
    expect(row).toMatchObject({ status: 'PENDING', provider: 'DEMO', amount: FEE });
    expect(`${s.payUrl.origin}${s.payUrl.pathname}`).toBe(`${demo.appUrl}/demo-gateway`);
    expect(s.payUrl.searchParams.get('txnRef')).toBe(row.txnRef);
    expect(s.payUrl.searchParams.get('amount')).toBe(String(FEE));
    expect(s.payUrl.searchParams.get('expiresAt')).toBe(row.expiresAt.toISOString());
    expect(s.sig).toBe(signPayLink(demo.secret, row.txnRef, FEE, row.expiresAt));
    expect(await gateway.get(row.txnRef)).toMatchObject({ status: 'PENDING', amount: FEE });
  });

  it('SUCCESS: payment SUCCEEDED, appointment CONFIRMED; repeated clicks settle once', async () => {
    const p = patients[1]!;
    const s = await holdAndPay(p);
    const res = await simulate(p, s, 'SUCCESS');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: { returnUrl: `/booking/result?provider=DEMO&paymentId=${s.paymentId}` },
    });
    const row = await paymentRow(s.paymentId);
    expect(row.status).toBe('SUCCEEDED');
    expect(row.paidAt).not.toBeNull();
    expect(row.providerTxnId).toMatch(/^\d{16}$/);
    expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
    expect(await slotStatus(s.slotId)).toBe('BOOKED');

    // The appointment detail carries the paid payment.
    const detail = await http().get(`/api/v1/appointments/${s.appointmentId}`).set(auth(p));
    expect(detail.status).toBe(200);
    expect(detail.body.data.payment).toEqual({
      id: s.paymentId,
      provider: 'DEMO',
      status: 'SUCCEEDED',
      amount: row.amount,
      refundedAmount: 0,
      paidAt: row.paidAt!.toISOString(),
      failureReason: null,
    });

    const events = await eventsFor(s.txnRef);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventKey: `${s.txnRef}:SUCCESS`,
      signatureValid: true,
      error: null,
    });
    expect(events[0]!.payload).not.toHaveProperty('signature');

    // Same click again: 200 with the same returnUrl, nothing changes.
    const again = await simulate(p, s, 'SUCCESS');
    expect(again.status).toBe(200);
    expect(again.body).toEqual(res.body);
    expect(await eventsFor(s.txnRef)).toHaveLength(1);
    expect((await paymentRow(s.paymentId)).updatedAt).toEqual(row.updatedAt);

    // A different outcome after payment is refused.
    const fail = await simulate(p, s, 'FAILED');
    expect(fail.status).toBe(409);
    expect(fail.body.error.code).toBe('PAYMENT_ALREADY_SUCCEEDED');
    expect((await paymentRow(s.paymentId)).status).toBe('SUCCEEDED');
  });

  it('concurrent clicks (SUCCESS x3 + FAILED) resolve to one outcome, processed once', async () => {
    const p = patients[2]!;
    const s = await holdAndPay(p);
    const replies = await Promise.all([
      simulate(p, s, 'SUCCESS'),
      simulate(p, s, 'SUCCESS'),
      simulate(p, s, 'FAILED'),
      simulate(p, s, 'SUCCESS'),
    ]);
    const statuses = replies.map((r) => r.status);
    const final = await paymentRow(s.paymentId);
    const events = await eventsFor(s.txnRef);
    expect(events).toHaveLength(1);
    if (final.status === 'SUCCEEDED') {
      expect(statuses.sort()).toEqual([200, 200, 200, 409]);
      expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
    } else {
      expect(final.status).toBe('FAILED');
      expect(statuses.sort()).toEqual([200, 409, 409, 409]);
    }
  });

  it('bad or foreign signature -> 400; other patients 404, doctor 403, anonymous 401', async () => {
    const [owner, other] = [patients[3]!, patients[4]!];
    const s = await holdAndPay(owner);
    const t = await holdAndPay(other);

    const flipped = `${s.sig.slice(0, -1)}${s.sig.endsWith('0') ? '1' : '0'}`;
    const bad = await simulate(owner, s, 'SUCCESS', flipped);
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_SIGNATURE');
    // A valid signature of another payment does not open this one.
    expect((await simulate(owner, s, 'SUCCESS', t.sig)).status).toBe(400);
    // Signed with another secret.
    const row = await paymentRow(s.paymentId);
    const wrongSecret = signPayLink(`${demo.secret}x`, row.txnRef, FEE, row.expiresAt);
    expect((await simulate(owner, s, 'SUCCESS', wrongSecret)).status).toBe(400);
    // Malformed body.
    expect((await simulate(owner, s, 'PAID')).status).toBe(400);

    expect((await simulate(other, s, 'SUCCESS')).status).toBe(404);
    expect((await simulate(doctor, s, 'SUCCESS')).status).toBe(403);
    const anonymous = await http()
      .post('/api/v1/payments/demo/simulate')
      .send({ txnRef: s.txnRef, outcome: 'SUCCESS', sig: s.sig });
    expect(anonymous.status).toBe(401);

    expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
    expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
    expect(await gateway.get(s.txnRef)).toMatchObject({ status: 'PENDING' });
    expect(await eventsFor(s.txnRef)).toHaveLength(0);
  });

  it('forged callbacks: bad signature is audited without the signature; wrong amount changes nothing', async () => {
    const s = await holdAndPay(patients[5]!);
    const txn = (await gateway.get(s.txnRef))!;
    const base = {
      txnRef: s.txnRef,
      amount: String(FEE),
      outcome: 'SUCCESS' as const,
      transId: txn.transId,
      paidAt: String(Date.now()),
    };

    const forged = signCallback('NOT-THE-DEMO-SECRET-0123456789abcdef', base);
    expect(await webhooks.handleCallback('DEMO', { body: forged, clientIp: '127.0.0.1' })).toBe(
      'INVALID_SIGNATURE',
    );
    const rejected = await prisma.webhookEvent.findFirstOrThrow({
      where: { provider: 'DEMO', signatureValid: false, createdAt: { gte: SUITE_START } },
      orderBy: { createdAt: 'desc' },
    });
    expect(rejected.payload).toEqual({
      txnRef: s.txnRef,
      amount: String(FEE),
      outcome: 'SUCCESS',
      ip: '127.0.0.1',
    });
    expect(JSON.stringify(rejected.payload)).not.toContain(forged.signature);

    const cheap = signCallback(demo.secret, { ...base, amount: String(FEE - 1000) });
    expect(await webhooks.handleCallback('DEMO', { body: cheap })).toBe('INVALID_AMOUNT');
    expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
    expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
  });

  it('FAILED -> payment FAILED (hold kept); CANCELLED on a retry -> FAILED; then not payable', async () => {
    const p = patients[6]!;
    const s = await holdAndPay(p);
    expect((await simulate(p, s, 'FAILED')).status).toBe(200);
    expect(await paymentRow(s.paymentId)).toMatchObject({
      status: 'FAILED',
      failureReason: 'DEMO_FAILED',
      providerTxnId: null,
    });
    expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');

    const retry = await pay(p, s.appointmentId, s.slotId);
    expect((await simulate(p, retry, 'CANCELLED')).status).toBe(200);
    expect(await paymentRow(retry.paymentId)).toMatchObject({
      status: 'FAILED',
      failureReason: 'DEMO_CANCELLED',
    });
    const late = await simulate(p, retry, 'SUCCESS');
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('APPOINTMENT_NOT_PAYABLE');
    expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
  });

  it('cancelling the confirmed visit refunds through process-refund -> REFUNDED', async () => {
    const p = patients[7]!;
    const s = await holdAndPay(p);
    expect((await simulate(p, s, 'SUCCESS')).status).toBe(200);
    expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');

    const cancel = await http()
      .post(`/api/v1/appointments/${s.appointmentId}/cancel`)
      .set(auth(p))
      .send({ reason: 'Bận việc đột xuất' });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.refundAmount).toBe(FEE);
    // A local `pnpm dev` worker shares this Redis queue and may run (and remove) the job first:
    // either way the payment ends REFUNDED exactly once.
    const status = (await paymentRow(s.paymentId)).status;
    expect(['REFUND_PENDING', 'REFUNDED']).toContain(status);
    const job = await paymentQueue.getJob(refundJobId(s.paymentId));
    if (status === 'REFUND_PENDING' && job) {
      expect(job.data).toMatchObject({ paymentId: s.paymentId, amount: FEE });
    }
    const data = { paymentId: s.paymentId, amount: FEE, reason: 'CANCELLED_BY_PATIENT' };
    expect(['REFUNDED', 'NOOP']).toContain(await refunds.processRefund(data));
    expect(await paymentRow(s.paymentId)).toMatchObject({
      status: 'REFUNDED',
      refundedAmount: FEE,
    });
    expect(await gateway.get(s.txnRef)).toMatchObject({ status: 'REFUNDED', refundedAmount: FEE });
    // The job again is a no-op; the gateway never refunds twice.
    expect(await refunds.processRefund(data)).toBe('NOOP');
    expect(await gateway.refund(s.txnRef, FEE)).toBe('ALREADY');
    await paymentQueue.remove(refundJobId(s.paymentId));
  });

  it('reconcile-payments: a lost callback is settled from the gateway; a vanished transaction expires', async () => {
    const [p0, p1] = [patients[0]!, patients[4]!];
    const lost = await holdAndPay(p0);
    const vanished = await holdAndPay(p1);
    // The click reached the gateway but its callback never arrived.
    expect(await gateway.transition(lost.txnRef, 'SUCCESS', true, new Date())).toBe('OK');
    await prisma.payment.update({
      where: { id: lost.paymentId },
      data: { createdAt: new Date(Date.now() - 20 * 60_000) },
    });
    // Gateway state gone (e.g. Redis flushed) and the link long expired.
    await redis.del(demoTxnKey(vanished.txnRef));
    await prisma.payment.update({
      where: { id: vanished.paymentId },
      data: {
        createdAt: new Date(Date.now() - 40 * 60_000),
        expiresAt: new Date(Date.now() - 30 * 60_000),
      },
    });

    await reconcile.run();
    expect((await paymentRow(lost.paymentId)).status).toBe('SUCCEEDED');
    expect(await apptStatus(lost.appointmentId)).toBe('CONFIRMED');
    expect((await paymentRow(vanished.paymentId)).status).toBe('EXPIRED');
  });
});
