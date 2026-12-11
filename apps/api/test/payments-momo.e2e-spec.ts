/**
 * MoMo (captureWallet) through the shared payments core (SYSTEM_DESIGN 8.3, 8.5) against the dev
 * Postgres + Redis. Test credentials are injected through MOMO_CONFIG; outbound HTTP goes to a fake
 * MoMo that checks the create request's signature, so nothing leaves the machine.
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
import { AppointmentLifecycleService } from '../src/modules/booking/appointment-lifecycle.service';
import { patientHoldKey } from '../src/modules/booking/booking-ids';
import { HTTP_FETCH } from '../src/modules/payments/http-fetch';
import {
  MOMO_SIGNATURE_FIELDS,
  signMomo,
} from '../src/modules/payments/providers/momo/momo-signing';
import { DEMO_CONFIG } from '../src/modules/payments/providers/demo/demo.config';
import { MOMO_CONFIG, type MomoConfig } from '../src/modules/payments/providers/momo/momo.config';
import { STRIPE_CONFIG } from '../src/modules/payments/providers/stripe/stripe.config';
import { VNPAY_CONFIG } from '../src/modules/payments/providers/vnpay/vnpay.config';
import { addDays, clinicDateOf } from '../src/modules/slots/slot-computation';
import { slotHoldKey } from '../src/modules/slots/slot-hold';
import { deleteTestUsers, TEST_EMAIL_DOMAIN, uniqueEmail } from './utils/auth-app';

const TZ = 'Asia/Ho_Chi_Minh';
const SUITE_START = new Date();
const FEE = 270_000;
/** Four days ahead: clear of the other booking/payment suites' days. */
const D = addDays(clinicDateOf(new Date(), TZ), 4);
const local = (hhmm: string): Date => fromZonedTime(`${D}T${hhmm}:00`, TZ);

const MOMO: MomoConfig = {
  partnerCode: 'MOMOE2ETEST01',
  accessKey: 'E2EACCESSKEY0001',
  secretKey: 'E2E-ONLY-MOMO-SECRET-0123456789abcdef',
  endpoint: 'https://momo.invalid',
  redirectUrl: 'http://localhost:3000/booking/result',
  ipnUrl: 'https://api.example.test/api/v1/payments/momo/ipn',
};

interface TestUser {
  userId: string;
  token: string;
}

interface PaidSetup {
  appointmentId: string;
  slotId: string;
  paymentId: string;
  txnRef: string;
}

let transId = 4_000_000_000 + Math.floor(Math.random() * 90_000_000);

describe('Payments + MoMo (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let bookingQueue: Queue;
  let paymentQueue: Queue;
  let tokens: TokenService;
  let lifecycle: AppointmentLifecycleService;
  let doctorId: string;
  let patients: TestUser[];
  let nextMinute = 0;
  /** Fake MoMo: 'ok' answers create with a payUrl, 'down' with a business error. */
  let createMode: 'ok' | 'down' = 'ok';
  const createRequests: Record<string, unknown>[] = [];
  const unexpectedCalls: string[] = [];

  const http = () => request(app.getHttpServer());

  const fakeMomo = (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url !== `${MOMO.endpoint}/v2/gateway/api/create`) {
      unexpectedCalls.push(url);
      return Promise.reject(new Error('outbound HTTP is disabled in e2e'));
    }
    const body = JSON.parse(String(init?.body)) as Record<string, string | number>;
    createRequests.push(body);
    const validSignature =
      body.signature ===
      signMomo(
        MOMO.secretKey,
        { ...body, accessKey: MOMO.accessKey },
        MOMO_SIGNATURE_FIELDS.create,
      );
    const ok = createMode === 'ok' && validSignature;
    return Promise.resolve(
      new Response(
        JSON.stringify(
          ok
            ? {
                partnerCode: body.partnerCode,
                orderId: body.orderId,
                requestId: body.requestId,
                amount: body.amount,
                resultCode: 0,
                message: 'Thành công.',
                payUrl: `https://test-payment.momo.vn/v2/gateway/pay?t=${String(body.orderId)}`,
              }
            : { resultCode: validSignature ? 99 : 11, message: 'error' },
        ),
        { status: ok ? 200 : 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );
  };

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
    const res = await http()
      .post('/api/v1/appointments/hold')
      .set('Authorization', `Bearer ${p.token}`)
      .send({ slotId });
    expect(res.status).toBe(201);
    return (res.body as { data: { appointmentId: string } }).data.appointmentId;
  }

  function createPayment(p: TestUser, appointmentId: string) {
    return http()
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${p.token}`)
      .send({ appointmentId, provider: 'MOMO' });
  }

  async function holdAndPay(p: TestUser): Promise<PaidSetup> {
    const slot = await newSlot();
    const appointmentId = await hold(p, slot.id);
    const res = await createPayment(p, appointmentId);
    expect(res.status).toBe(201);
    const paymentId = (res.body as { data: { paymentId: string } }).data.paymentId;
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    return { appointmentId, slotId: slot.id, paymentId, txnRef: row.txnRef };
  }

  /** IPN body as MoMo posts it, signed with the test secret. */
  function ipnBody(
    s: { txnRef: string },
    overrides: Record<string, string | number> = {},
    secret = MOMO.secretKey,
  ): Record<string, string | number> {
    const body: Record<string, string | number> = {
      partnerCode: MOMO.partnerCode,
      orderId: s.txnRef,
      requestId: `req-${transId}`,
      amount: FEE,
      orderInfo: 'Thanh toán lịch khám',
      orderType: 'momo_wallet',
      transId: transId++,
      resultCode: 0,
      message: 'Thành công.',
      payType: 'qr',
      responseTime: Date.now(),
      extraData: '',
      ...overrides,
    };
    body.signature = signMomo(
      secret,
      { ...body, accessKey: MOMO.accessKey },
      MOMO_SIGNATURE_FIELDS.callback,
    );
    return body;
  }

  const ipn = (body: unknown) =>
    http()
      .post('/api/v1/payments/momo/ipn')
      .send(body as object);
  /** The redirect MoMo sends to the FE carries the same signed fields as a query string. */
  const asQuery = (body: Record<string, string | number>) =>
    new URLSearchParams(
      Object.entries(body).map(([k, v]): [string, string] => [k, String(v)]),
    ).toString();

  const paymentRow = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });
  const apptStatus = async (id: string) =>
    (await prisma.appointment.findUniqueOrThrow({ where: { id }, select: { status: true } }))
      .status;
  const slotStatus = async (id: string) =>
    (await prisma.slot.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
  const eventsFor = (txnRef: string) =>
    prisma.webhookEvent.findMany({ where: { provider: 'MOMO', eventKey: { startsWith: txnRef } } });

  async function expire(appointmentId: string): Promise<void> {
    await prisma.appointment.update({
      where: { id: appointmentId },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await lifecycle.expireHold(appointmentId)).toBe('EXPIRED');
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DEMO_CONFIG)
      .useValue(null)
      .overrideProvider(MOMO_CONFIG)
      .useValue(MOMO)
      // Independent of the developer's .env: only MoMo is configured in this suite.
      .overrideProvider(STRIPE_CONFIG)
      .useValue(null)
      .overrideProvider(VNPAY_CONFIG)
      .useValue(null)
      .overrideProvider(HTTP_FETCH)
      .useValue(fakeMomo)
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    redis = app.get<Redis>(REDIS);
    bookingQueue = app.get<Queue>(getQueueToken(QueueName.BOOKING));
    paymentQueue = app.get<Queue>(getQueueToken(QueueName.PAYMENT));
    tokens = app.get(TokenService);
    lifecycle = app.get(AppointmentLifecycleService);

    await cleanup();
    const specialty = await prisma.specialty.findFirstOrThrow({ select: { id: true } });
    const doctorUser = await prisma.user.create({
      data: {
        email: uniqueEmail('momo-doctor'),
        fullName: 'BS Kiểm Thử MoMo',
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: { create: { specialtyId: specialty.id, title: 'BS', consultationFee: FEE } },
      },
      select: { doctorProfile: { select: { id: true } } },
    });
    doctorId = doctorUser.doctorProfile!.id;
    patients = await Promise.all(
      Array.from({ length: 4 }, (_, i) => createUser(Role.PATIENT, `momo-p${i}`)),
    );
  });

  beforeEach(() => {
    createMode = 'ok';
  });

  afterAll(async () => {
    if (prisma) await cleanup();
    if (app) await app.close();
    expect(unexpectedCalls).toEqual([]);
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
      select: { id: true, payments: { select: { id: true } } },
    });
    const paymentIds = appts.flatMap((a) => a.payments.map((p) => p.id));
    await Promise.all([
      ...appts.map((a) => bookingQueue.remove(expireHoldJobId(a.id)).catch(() => 0)),
      ...paymentIds.map((id) => paymentQueue.remove(refundJobId(id)).catch(() => 0)),
    ]);
    const slots = await prisma.slot.findMany({
      where: { doctor: { user: { email: testEmail } } },
      select: { id: true },
    });
    const users = await prisma.user.findMany({ where: { email: testEmail }, select: { id: true } });
    const keys = [
      ...slots.map((s) => slotHoldKey(s.id)),
      ...users.map((u) => patientHoldKey(u.id)),
    ];
    if (keys.length > 0) await redis.del(...keys);
    await prisma.webhookEvent.deleteMany({
      where: {
        provider: 'MOMO',
        OR: [
          { payload: { path: ['partnerCode'], equals: MOMO.partnerCode } },
          // Rejected deliveries of this run (their payload is only a whitelist + caller IP).
          { signatureValid: false, createdAt: { gte: SUITE_START } },
        ],
      },
    });
    await prisma.payment.deleteMany({ where: { appointmentId: { in: appts.map((a) => a.id) } } });
    await prisma.appointment.deleteMany({ where: { id: { in: appts.map((a) => a.id) } } });
    await deleteTestUsers(prisma);
  }

  it('GET /payments/providers lists MoMo when it is configured', async () => {
    const res = await http().get('/api/v1/payments/providers');
    expect(res.body).toEqual({ data: { providers: ['MOMO'] } });
  });

  describe('POST /payments (MOMO)', () => {
    it('creates a PENDING payment through a signed captureWallet request', async () => {
      const s = await holdAndPay(patients[0]!);
      const row = await paymentRow(s.paymentId);
      expect(row).toMatchObject({ status: 'PENDING', provider: 'MOMO', amount: FEE });
      expect(row.payUrl).toBe(`https://test-payment.momo.vn/v2/gateway/pay?t=${s.txnRef}`);
      const sent = createRequests.at(-1)!;
      expect(sent).toMatchObject({
        partnerCode: MOMO.partnerCode,
        requestType: 'captureWallet',
        orderId: s.txnRef,
        amount: FEE,
        ipnUrl: MOMO.ipnUrl,
        autoCapture: true,
      });
      // The MoMo order dies with the 10-minute hold.
      expect([9, 10]).toContain(sent.orderExpireTime);
    });

    it('a gateway refusal -> 503 and the payment is FAILED (CREATE_FAILED)', async () => {
      const p = patients[1]!;
      const slot = await newSlot();
      const appointmentId = await hold(p, slot.id);
      createMode = 'down';
      const res = await createPayment(p, appointmentId);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE');
      const rows = await prisma.payment.findMany({ where: { appointmentId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'FAILED', failureReason: 'CREATE_FAILED' });
    });
  });

  describe('POST /payments/momo/ipn', () => {
    it('success -> 204, CONFIRMED/BOOKED/SUCCEEDED; duplicate -> 204, processed once', async () => {
      const s = await holdAndPay(patients[0]!);
      const body = ipnBody(s);
      const res = await ipn(body);
      expect(res.status).toBe(204);
      expect(res.text).toBe('');
      const row = await paymentRow(s.paymentId);
      expect(row).toMatchObject({ status: 'SUCCEEDED', providerTxnId: String(body.transId) });
      expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
      expect(await slotStatus(s.slotId)).toBe('BOOKED');
      const events = await eventsFor(s.txnRef);
      expect(events).toHaveLength(1);
      expect(events[0]!.eventKey).toBe(`${s.txnRef}:${body.transId}:0`);
      expect(events[0]!.payload).not.toHaveProperty('signature');

      expect((await ipn(body)).status).toBe(204);
      expect(await eventsFor(s.txnRef)).toHaveLength(1);
      expect((await paymentRow(s.paymentId)).updatedAt).toEqual(row.updatedAt);
    });

    it('bad signature -> 400 INVALID_SIGNATURE + audit row; nothing changes', async () => {
      const s = await holdAndPay(patients[1]!);
      const before = await prisma.webhookEvent.count({
        where: { provider: 'MOMO', signatureValid: false },
      });
      const forged = await ipn(ipnBody(s, {}, 'not-the-secret'));
      expect(forged.status).toBe(400);
      expect(forged.body.error.code).toBe('INVALID_SIGNATURE');
      const tampered = await ipn({ ...ipnBody(s), amount: 1000 });
      expect(tampered.status).toBe(400);
      const foreign = await ipn(ipnBody(s, { partnerCode: 'MOMOOTHER' }));
      expect(foreign.status).toBe(400);
      expect(
        await prisma.webhookEvent.count({ where: { provider: 'MOMO', signatureValid: false } }),
      ).toBe(before + 3);
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
    });

    it('amount mismatch -> 400; unknown orderId -> 404; nothing changes', async () => {
      const s = await holdAndPay(patients[1]!);
      const wrong = await ipn(ipnBody(s, { amount: FEE - 1000 }));
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.code).toBe('PAYMENT_AMOUNT_MISMATCH');
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect((await ipn(ipnBody({ txnRef: 'MBUNKNOWNMOMO0000000' }))).status).toBe(404);
    });

    it('failure code -> FAILED; in-progress codes change nothing', async () => {
      const s = await holdAndPay(patients[2]!);
      expect((await ipn(ipnBody(s, { resultCode: 9000 }))).status).toBe(204);
      expect((await ipn(ipnBody(s, { resultCode: 7000 }))).status).toBe(204);
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect(await eventsFor(s.txnRef)).toHaveLength(0);

      expect((await ipn(ipnBody(s, { resultCode: 1006, transId: 0 }))).status).toBe(204);
      expect(await paymentRow(s.paymentId)).toMatchObject({
        status: 'FAILED',
        failureReason: 'MOMO_1006',
      });
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
    });

    it('late success after expiry with the slot taken -> REFUND_PENDING + refund job', async () => {
      const [, , p2, p3] = patients;
      const s = await holdAndPay(p2!);
      await expire(s.appointmentId);
      const other = await hold(p3!, s.slotId);

      expect((await ipn(ipnBody(s))).status).toBe(204);
      expect(await paymentRow(s.paymentId)).toMatchObject({
        status: 'REFUND_PENDING',
        failureReason: 'SLOT_CONFLICT',
      });
      expect(await apptStatus(s.appointmentId)).toBe('EXPIRED');
      expect(await apptStatus(other)).toBe('PENDING_PAYMENT');
      const job = await paymentQueue.getJob(refundJobId(s.paymentId));
      expect(job?.data).toEqual({ paymentId: s.paymentId, amount: FEE, reason: 'SLOT_CONFLICT' });
      await paymentQueue.remove(refundJobId(s.paymentId));
    });

    it('5 concurrent identical IPNs are processed exactly once', async () => {
      const s = await holdAndPay(patients[3]!);
      const body = ipnBody(s);
      const replies = await Promise.all(Array.from({ length: 5 }, () => ipn(body)));
      expect(replies.map((r) => r.status)).toEqual([204, 204, 204, 204, 204]);
      expect(await eventsFor(s.txnRef)).toHaveLength(1);
      expect((await paymentRow(s.paymentId)).status).toBe('SUCCEEDED');
      expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
    });
  });

  describe('GET /payments/momo/verify-return', () => {
    it('verifies the redirect signature and reports the DB state without changing it', async () => {
      const s = await holdAndPay(patients[0]!);
      const query = asQuery(ipnBody(s));
      const res = await http().get(`/api/v1/payments/momo/verify-return?${query}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: s.paymentId, provider: 'MOMO', status: 'PENDING' });
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');

      const tampered = query.replace(`amount=${FEE}`, 'amount=1000');
      const bad = await http().get(`/api/v1/payments/momo/verify-return?${tampered}`);
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('INVALID_SIGNATURE');
      const dup = await http().get(
        `/api/v1/payments/momo/verify-return?${query}&orderId=${s.txnRef}`,
      );
      expect(dup.status).toBe(400);
    });
  });
});
