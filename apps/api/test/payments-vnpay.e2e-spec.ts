/**
 * Payments core + VNPay (SYSTEM_DESIGN 6.5, 6.8, 8.2, 8.5, 8.6) against the dev Postgres + Redis.
 * VNPay credentials are test values injected through VNPAY_CONFIG; outbound HTTP is replaced so
 * nothing leaves the machine (querydr/refund are mocked on the adapter). IPNs are signed here with
 * the test secret exactly like VNPay signs them.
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
import { type ProviderTxnStatus } from '../src/modules/payments/payment-provider.adapter';
import { PaymentReconcileService } from '../src/modules/payments/payment-reconcile.service';
import { PaymentRefundsService } from '../src/modules/payments/payment-refunds.service';
import { DEMO_CONFIG } from '../src/modules/payments/providers/demo/demo.config';
import { MOMO_CONFIG } from '../src/modules/payments/providers/momo/momo.config';
import { STRIPE_CONFIG } from '../src/modules/payments/providers/stripe/stripe.config';
import { VnpayAdapter } from '../src/modules/payments/providers/vnpay/vnpay.adapter';
import {
  VNPAY_CONFIG,
  type VnpayConfig,
} from '../src/modules/payments/providers/vnpay/vnpay.config';
import {
  buildSignData,
  formatVnpDate,
  hmacSha512,
} from '../src/modules/payments/providers/vnpay/vnpay-signing';
import { RealtimeEmitter } from '../src/modules/realtime/realtime-emitter';
import { addDays, clinicDateOf } from '../src/modules/slots/slot-computation';
import { slotHoldKey } from '../src/modules/slots/slot-hold';
import { deleteTestUsers, TEST_EMAIL_DOMAIN, uniqueEmail } from './utils/auth-app';

const TZ = 'Asia/Ho_Chi_Minh';
const SUITE_START = new Date();
const FEE = 250_000;
/** Three days ahead: clear of the booking e2e's day, inside the 30-day horizon. */
const D = addDays(clinicDateOf(new Date(), TZ), 3);
const local = (hhmm: string): Date => fromZonedTime(`${D}T${hhmm}:00`, TZ);

const VNPAY: VnpayConfig = {
  tmnCode: 'E2ETEST1',
  hashSecret: 'E2E-ONLY-VNPAY-SECRET-0123456789ABCDEF',
  paymentUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
  apiUrl: 'https://vnpay.invalid/merchant_webapi/api/transaction',
  returnUrl: 'http://localhost:3000/booking/result',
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
  payUrl: string;
}

let txnNo = 14_000_000 + Math.floor(Math.random() * 900_000);

describe('Payments + VNPay (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let bookingQueue: Queue;
  let paymentQueue: Queue;
  let tokens: TokenService;
  let lifecycle: AppointmentLifecycleService;
  let adapter: VnpayAdapter;
  let refunds: PaymentRefundsService;
  let reconcile: PaymentReconcileService;
  let emitter: RealtimeEmitter;
  let doctorId: string;
  let doctor: TestUser;
  let admin: TestUser;
  let patients: TestUser[];
  let nextMinute = 0;
  const outboundCalls: string[] = [];

  const http = () => request(app.getHttpServer());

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
      .send({ appointmentId, provider: 'VNPAY' });
  }

  async function pay(p: TestUser, appointmentId: string, slotId: string): Promise<PaidSetup> {
    const res = await createPayment(p, appointmentId);
    expect(res.status).toBe(201);
    const data = (res.body as { data: { paymentId: string; payUrl: string } }).data;
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: data.paymentId } });
    return { appointmentId, slotId, paymentId: row.id, txnRef: row.txnRef, payUrl: data.payUrl };
  }

  async function holdAndPay(p: TestUser): Promise<PaidSetup> {
    const slot = await newSlot();
    const appointmentId = await hold(p, slot.id);
    return pay(p, appointmentId, slot.id);
  }

  /** IPN params as VNPay sends them for this payment. */
  function ipnParams(
    s: { txnRef: string },
    overrides: Record<string, string> = {},
  ): Record<string, string> {
    return {
      vnp_Amount: String(FEE * 100),
      vnp_BankCode: 'NCB',
      vnp_BankTranNo: `VNP${txnNo}`,
      vnp_CardType: 'ATM',
      vnp_OrderInfo: 'Thanh toan lich kham',
      vnp_PayDate: formatVnpDate(new Date()),
      vnp_ResponseCode: '00',
      vnp_TmnCode: VNPAY.tmnCode,
      vnp_TransactionNo: String(txnNo++),
      vnp_TransactionStatus: '00',
      vnp_TxnRef: s.txnRef,
      ...overrides,
    };
  }

  function signed(params: Record<string, string>, secret = VNPAY.hashSecret): string {
    const data = buildSignData(params);
    return `${data}&vnp_SecureHashType=HmacSHA512&vnp_SecureHash=${hmacSha512(secret, data)}`;
  }

  async function ipn(query: string): Promise<{ RspCode: string; Message: string }> {
    const res = await http().get(`/api/v1/payments/vnpay/ipn?${query}`);
    expect(res.status).toBe(200);
    return res.body as { RspCode: string; Message: string };
  }

  const paymentRow = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });
  const apptStatus = async (id: string) =>
    (await prisma.appointment.findUniqueOrThrow({ where: { id }, select: { status: true } }))
      .status;
  const slotStatus = async (id: string) =>
    (await prisma.slot.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
  const eventsFor = (txnRef: string) =>
    prisma.webhookEvent.findMany({
      where: { provider: 'VNPAY', eventKey: { startsWith: txnRef } },
    });

  /** Ends the hold as if its expire job ran after holdExpiresAt. */
  async function expire(appointmentId: string): Promise<void> {
    await prisma.appointment.update({
      where: { id: appointmentId },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    expect(await lifecycle.expireHold(appointmentId)).toBe('EXPIRED');
  }

  beforeAll(async () => {
    const failingFetch = (input: unknown) => {
      outboundCalls.push(String(input));
      return Promise.reject(new Error('outbound HTTP is disabled in e2e'));
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DEMO_CONFIG)
      .useValue(null)
      .overrideProvider(VNPAY_CONFIG)
      .useValue(VNPAY)
      // Independent of the developer's .env: only VNPay is configured in this suite.
      .overrideProvider(STRIPE_CONFIG)
      .useValue(null)
      .overrideProvider(MOMO_CONFIG)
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
    lifecycle = app.get(AppointmentLifecycleService);
    adapter = app.get(VnpayAdapter);
    refunds = app.get(PaymentRefundsService);
    reconcile = app.get(PaymentReconcileService);
    emitter = app.get(RealtimeEmitter);

    await cleanup();
    const specialty = await prisma.specialty.findFirstOrThrow({ select: { id: true } });
    const doctorUser = await prisma.user.create({
      data: {
        email: uniqueEmail('pay-doctor'),
        fullName: 'BS Kiểm Thử Thanh Toán',
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: { create: { specialtyId: specialty.id, title: 'BS', consultationFee: FEE } },
      },
      select: { id: true, role: true, tokenVersion: true, doctorProfile: { select: { id: true } } },
    });
    doctorId = doctorUser.doctorProfile!.id;
    doctor = { userId: doctorUser.id, token: tokens.signAccessToken(doctorUser) };
    admin = await createUser(Role.ADMIN, 'pay-admin');
    patients = await Promise.all(
      Array.from({ length: 6 }, (_, i) => createUser(Role.PATIENT, `pay-p${i}`)),
    );
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (prisma) await cleanup();
    if (app) await app.close();
    // No test may reach a real gateway.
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
        provider: 'VNPAY',
        OR: [
          { payload: { path: ['vnp_TmnCode'], equals: VNPAY.tmnCode } },
          // The empty-query probe in the bad-signature test.
          // Rejected deliveries of this run (their payload is only a whitelist + caller IP).
          { signatureValid: false, createdAt: { gte: SUITE_START } },
        ],
      },
    });
    await prisma.payment.deleteMany({ where: { appointmentId: { in: appts.map((a) => a.id) } } });
    await prisma.appointment.deleteMany({ where: { id: { in: appts.map((a) => a.id) } } });
    await deleteTestUsers(prisma);
  }

  it('GET /payments/providers lists configured providers (public)', async () => {
    const res = await http().get('/api/v1/payments/providers');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { providers: ['VNPAY'] } });
  });

  describe('POST /payments', () => {
    it('creates a PENDING payment and a signed VNPay URL that expires with the hold', async () => {
      const p = patients[0]!;
      const s = await holdAndPay(p);
      const appt = await prisma.appointment.findUniqueOrThrow({ where: { id: s.appointmentId } });
      const row = await paymentRow(s.paymentId);
      expect(row).toMatchObject({ status: 'PENDING', amount: FEE, provider: 'VNPAY' });
      expect(row.expiresAt.toISOString()).toBe(appt.holdExpiresAt!.toISOString());
      expect(row.txnRef).toMatch(/^MB[0-9A-Z]{20,30}$/);
      expect(row.payUrl).toBe(s.payUrl);

      const url = new URL(s.payUrl);
      expect(url.searchParams.get('vnp_Amount')).toBe(String(FEE * 100));
      expect(url.searchParams.get('vnp_TxnRef')).toBe(row.txnRef);
      expect(url.searchParams.get('vnp_ExpireDate')).toBe(formatVnpDate(appt.holdExpiresAt!));
      expect(url.searchParams.get('vnp_CreateDate')).toBe(formatVnpDate(row.createdAt));
      expect(adapter.verifyCallback({ query: url.search.slice(1) }).valid).toBe(true);

      // A retry creates a new payment with a fresh txnRef; the first stays PENDING.
      const again = await createPayment(p, s.appointmentId);
      expect(again.status).toBe(201);
      const second = await paymentRow(
        (again.body as { data: { paymentId: string } }).data.paymentId,
      );
      expect(second.txnRef).not.toBe(row.txnRef);
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
    });

    it('rejects expired holds (409), unconfigured providers (422), others (404/403/401)', async () => {
      const [p, other] = patients;
      const slot = await newSlot();
      const appointmentId = await hold(p!, slot.id);

      const momo = await http()
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${p!.token}`)
        .send({ appointmentId, provider: 'MOMO' });
      expect(momo.status).toBe(422);
      expect(momo.body.error.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE');

      const foreign = await createPayment(other!, appointmentId);
      expect(foreign.status).toBe(404);
      const asDoctor = await createPayment(doctor, appointmentId);
      expect(asDoctor.status).toBe(403);
      const anonymous = await http()
        .post('/api/v1/payments')
        .send({ appointmentId, provider: 'VNPAY' });
      expect(anonymous.status).toBe(401);

      await expire(appointmentId);
      const late = await createPayment(p!, appointmentId);
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe('APPOINTMENT_NOT_PAYABLE');
    });
  });

  describe('GET /payments/vnpay/ipn', () => {
    it('rate limited per caller IP -> HTTP 200 RspCode 99 (VNPay retries later)', async () => {
      await ipn('vnp_TxnRef=MBRATELIMIT');
      const keys = await redis.keys('ratelimit:ipn:VNPAY:*');
      expect(keys.length).toBeGreaterThan(0);
      await Promise.all(keys.map((k) => redis.set(k, '120', 'EX', 60)));
      expect(await ipn('vnp_TxnRef=MBRATELIMIT')).toEqual({
        RspCode: '99',
        Message: 'Too many requests',
      });
      await redis.del(...keys);
    });

    it('success: payment SUCCEEDED, appointment CONFIRMED, slot BOOKED; duplicate -> 02', async () => {
      const p = patients[1]!;
      const s = await holdAndPay(p);
      const emitted = jest.spyOn(emitter, 'paymentUpdated');
      const query = signed(ipnParams(s));

      expect(await ipn(query)).toEqual({ RspCode: '00', Message: 'Confirm Success' });
      const row = await paymentRow(s.paymentId);
      expect(row.status).toBe('SUCCEEDED');
      expect(row.paidAt).not.toBeNull();
      expect(row.providerTxnId).toMatch(/^\d+$/);
      expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
      expect(await slotStatus(s.slotId)).toBe('BOOKED');
      expect(emitted).toHaveBeenCalledWith(p.userId, {
        appointmentId: s.appointmentId,
        paymentId: s.paymentId,
        status: 'SUCCEEDED',
      });
      // Hold keys are gone after confirmation.
      expect(await redis.get(slotHoldKey(s.slotId))).toBeNull();

      const events = await eventsFor(s.txnRef);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ signatureValid: true, error: null });
      expect(events[0]!.processedAt).not.toBeNull();
      expect(events[0]!.payload).not.toHaveProperty('vnp_SecureHash');

      expect(await ipn(query)).toMatchObject({ RspCode: '02' });
      expect(await eventsFor(s.txnRef)).toHaveLength(1);
      expect((await paymentRow(s.paymentId)).updatedAt).toEqual(row.updatedAt);

      // Paying again is refused; the owner sees the stored state.
      const again = await createPayment(p, s.appointmentId);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('PAYMENT_ALREADY_SUCCEEDED');
      const get = await http()
        .get(`/api/v1/payments/${s.paymentId}`)
        .set('Authorization', `Bearer ${p.token}`);
      expect(get.status).toBe(200);
      expect(get.body.data).toMatchObject({ id: s.paymentId, status: 'SUCCEEDED', amount: FEE });
      expect(get.body.data).not.toHaveProperty('txnRef');
    });

    it('bad signature -> 97 and an audit row with signatureValid=false, no state change', async () => {
      const s = await holdAndPay(patients[2]!);
      const before = await prisma.webhookEvent.count({
        where: { provider: 'VNPAY', signatureValid: false },
      });
      expect(await ipn(signed(ipnParams(s), 'not-the-secret'))).toMatchObject({ RspCode: '97' });
      const tampered = signed(ipnParams(s)).replace(/vnp_ResponseCode=00/, 'vnp_ResponseCode=24');
      expect(await ipn(tampered)).toMatchObject({ RspCode: '97' });
      expect(await ipn('')).toMatchObject({ RspCode: '97' });

      const after = await prisma.webhookEvent.findMany({
        where: { provider: 'VNPAY', signatureValid: false },
        orderBy: { createdAt: 'desc' },
        take: 3,
      });
      expect(
        await prisma.webhookEvent.count({ where: { provider: 'VNPAY', signatureValid: false } }),
      ).toBe(before + 3);
      expect(after[0]!.error).toMatch(/^INVALID_SIGNATURE/);
      expect(JSON.stringify(after.map((e) => e.payload))).not.toContain('vnp_SecureHash');
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
    });

    it('wrong amount -> 04; unknown txnRef -> 01; nothing changes', async () => {
      const s = await holdAndPay(patients[2]!);
      expect(
        await ipn(signed(ipnParams(s, { vnp_Amount: String((FEE - 1000) * 100) }))),
      ).toMatchObject({ RspCode: '04' });
      expect(await ipn(signed(ipnParams(s, { vnp_Amount: '2500050' })))).toMatchObject({
        RspCode: '04',
      });
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');

      expect(await ipn(signed(ipnParams({ txnRef: 'MBUNKNOWN0000000000000' })))).toMatchObject({
        RspCode: '01',
      });
    });

    it('failure code -> FAILED (appointment keeps its hold)', async () => {
      const s = await holdAndPay(patients[2]!);
      const query = signed(
        ipnParams(s, {
          vnp_ResponseCode: '24',
          vnp_TransactionStatus: '02',
          vnp_TransactionNo: '0',
        }),
      );
      expect(await ipn(query)).toMatchObject({ RspCode: '00' });
      const row = await paymentRow(s.paymentId);
      expect(row.status).toBe('FAILED');
      expect(row.failureReason).toBe('VNPAY_24/02');
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
      expect(await ipn(query)).toMatchObject({ RspCode: '02' });
    });

    it('success after the hold expired, slot still free -> CONFIRMED', async () => {
      const s = await holdAndPay(patients[3]!);
      await expire(s.appointmentId);
      expect((await paymentRow(s.paymentId)).status).toBe('EXPIRED');

      expect(await ipn(signed(ipnParams(s)))).toMatchObject({ RspCode: '00' });
      expect((await paymentRow(s.paymentId)).status).toBe('SUCCEEDED');
      expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
      expect(await slotStatus(s.slotId)).toBe('BOOKED');
    });

    it('success after the hold expired and another patient took the slot -> REFUND_PENDING + refund job', async () => {
      const [, , , , p4, p5] = patients;
      const s = await holdAndPay(p4!);
      await expire(s.appointmentId);
      const otherAppt = await hold(p5!, s.slotId);

      expect(await ipn(signed(ipnParams(s)))).toMatchObject({ RspCode: '00' });
      const row = await paymentRow(s.paymentId);
      expect(row).toMatchObject({ status: 'REFUND_PENDING', failureReason: 'SLOT_CONFLICT' });
      expect(row.paidAt).not.toBeNull();
      expect(await apptStatus(s.appointmentId)).toBe('EXPIRED');
      expect(await apptStatus(otherAppt)).toBe('PENDING_PAYMENT');
      expect(await slotStatus(s.slotId)).toBe('AVAILABLE');

      const job = await paymentQueue.getJob(refundJobId(s.paymentId));
      expect(job?.name).toBe('process-refund');
      expect(job?.data).toEqual({ paymentId: s.paymentId, amount: FEE, reason: 'SLOT_CONFLICT' });

      // process-refund (adapter mocked): asks the gateway first, then REFUNDED with the amount.
      const querySpy = jest.spyOn(adapter, 'queryTransaction').mockResolvedValue({
        state: 'SUCCEEDED',
        amount: FEE,
        providerTxnId: '1',
        paidAt: null,
        resultCode: '00/00',
      });
      const refundSpy = jest.spyOn(adapter, 'refund').mockResolvedValue({
        ok: true,
        retryable: false,
        providerRefundId: 'R1',
        resultCode: '00',
      });
      expect(await refunds.processRefund(job!.data)).toBe('REFUNDED');
      expect(querySpy).toHaveBeenCalledTimes(1);
      expect(refundSpy).toHaveBeenCalledTimes(1);
      expect(await paymentRow(s.paymentId)).toMatchObject({
        status: 'REFUNDED',
        refundedAmount: FEE,
      });
      // Running the job again is a no-op.
      expect(await refunds.processRefund(job!.data)).toBe('NOOP');
      expect(refundSpy).toHaveBeenCalledTimes(1);
      await paymentQueue.remove(refundJobId(s.paymentId));
    });

    it('a refund retry asks the gateway first and never refunds twice', async () => {
      const s = await holdAndPay(patients[3]!);
      await prisma.payment.update({
        where: { id: s.paymentId },
        data: { status: 'REFUND_PENDING', paidAt: new Date(), failureReason: 'SLOT_CONFLICT' },
      });
      jest.spyOn(adapter, 'queryTransaction').mockResolvedValue({
        state: 'REFUNDED',
        amount: FEE,
        providerTxnId: '1',
        paidAt: null,
        resultCode: '00/05',
      });
      const refundSpy = jest.spyOn(adapter, 'refund');
      const data = { paymentId: s.paymentId, amount: FEE, reason: 'SLOT_CONFLICT' };
      expect(await refunds.processRefund(data)).toBe('REFUNDED');
      expect(refundSpy).not.toHaveBeenCalled();
    });

    it('two payments both succeed -> the second becomes REFUND_PENDING (DUPLICATE_PAYMENT)', async () => {
      const p = patients[0]!;
      const first = await holdAndPay(p);
      const second = await pay(p, first.appointmentId, first.slotId);

      expect(await ipn(signed(ipnParams(second)))).toMatchObject({ RspCode: '00' });
      expect(await ipn(signed(ipnParams(first)))).toMatchObject({ RspCode: '00' });
      expect((await paymentRow(second.paymentId)).status).toBe('SUCCEEDED');
      expect(await paymentRow(first.paymentId)).toMatchObject({
        status: 'REFUND_PENDING',
        failureReason: 'DUPLICATE_PAYMENT',
      });
      expect(await apptStatus(first.appointmentId)).toBe('CONFIRMED');
      expect(await paymentQueue.getJob(refundJobId(first.paymentId))).toBeDefined();
      await paymentQueue.remove(refundJobId(first.paymentId));
    });

    it('late success whose visit time already passed -> REFUND_PENDING (SLOT_IN_PAST)', async () => {
      const s = await holdAndPay(patients[1]!);
      const past = new Date(Date.now() - 86_400_000 - Math.floor(Math.random() * 1e6) * 1000);
      await prisma.slot.update({
        where: { id: s.slotId },
        data: { startAt: past, endAt: new Date(past.getTime() + 30 * 60_000) },
      });
      expect(await ipn(signed(ipnParams(s)))).toMatchObject({ RspCode: '00' });
      expect(await paymentRow(s.paymentId)).toMatchObject({
        status: 'REFUND_PENDING',
        failureReason: 'SLOT_IN_PAST',
      });
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
      expect(await slotStatus(s.slotId)).toBe('AVAILABLE');
      await paymentQueue.remove(refundJobId(s.paymentId));
    });

    it('5 concurrent identical IPNs are processed exactly once', async () => {
      const s = await holdAndPay(patients[5]!);
      const query = signed(ipnParams(s));
      const replies = await Promise.all(Array.from({ length: 5 }, () => ipn(query)));
      const codes = replies.map((r) => r.RspCode).sort();
      expect(codes).toEqual(['00', '02', '02', '02', '02']);
      expect(await eventsFor(s.txnRef)).toHaveLength(1);
      expect((await paymentRow(s.paymentId)).status).toBe('SUCCEEDED');
      expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
    });
  });

  describe('GET /payments/vnpay/verify-return', () => {
    it('verifies the signature and reports the DB state without changing it', async () => {
      const s = await holdAndPay(patients[2]!);
      // The return URL says "paid", but only the IPN may change state.
      const query = signed(ipnParams(s));
      const res = await http().get(`/api/v1/payments/vnpay/verify-return?${query}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: s.paymentId, status: 'PENDING' });
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');

      const tampered = query.replace(`vnp_Amount=${FEE * 100}`, 'vnp_Amount=100');
      const bad = await http().get(`/api/v1/payments/vnpay/verify-return?${tampered}`);
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('INVALID_SIGNATURE');
    });
  });

  describe('GET /payments/:id authorization', () => {
    it('owner and admin see it; other patients and doctors get 404; anonymous 401', async () => {
      const [owner, other] = patients;
      const s = await holdAndPay(owner!);
      const get = (u?: TestUser) => {
        const req = http().get(`/api/v1/payments/${s.paymentId}`);
        return u ? req.set('Authorization', `Bearer ${u.token}`) : req;
      };
      expect((await get(owner)).status).toBe(200);
      expect((await get(admin)).status).toBe(200);
      expect((await get(other)).status).toBe(404);
      expect((await get(doctor)).status).toBe(404);
      expect((await get()).status).toBe(401);
    });
  });

  describe('reconcile-payments', () => {
    it('applies querydr results to stale payments and sweeps lost hold expiries', async () => {
      const [p0, p1, p2] = patients;
      const paid = await holdAndPay(p0!);
      const unpaid = await holdAndPay(p1!);
      const lostHold = await holdAndPay(p2!);
      const old = new Date(Date.now() - 20 * 60_000);
      await prisma.payment.update({ where: { id: paid.paymentId }, data: { createdAt: old } });
      await prisma.payment.update({
        where: { id: unpaid.paymentId },
        data: {
          createdAt: new Date(Date.now() - 40 * 60_000),
          expiresAt: new Date(Date.now() - 30 * 60_000),
        },
      });
      // Hold ended long ago but its expire job never ran.
      await prisma.appointment.update({
        where: { id: lostHold.appointmentId },
        data: { holdExpiresAt: new Date(Date.now() - 10 * 60_000) },
      });

      const answers = new Map<string, ProviderTxnStatus>([
        [
          paid.paymentId,
          {
            state: 'SUCCEEDED',
            amount: FEE,
            providerTxnId: '99887766',
            paidAt: new Date(),
            resultCode: '00/00',
          },
        ],
        [
          unpaid.paymentId,
          { state: 'NOT_FOUND', amount: null, providerTxnId: null, paidAt: null, resultCode: '91' },
        ],
      ]);
      const query = jest.spyOn(adapter, 'queryTransaction').mockImplementation((payment) =>
        Promise.resolve(
          answers.get(payment.id) ?? {
            state: 'UNKNOWN',
            amount: null,
            providerTxnId: null,
            paidAt: null,
            resultCode: '99',
          },
        ),
      );

      await reconcile.run();
      expect(query).toHaveBeenCalledWith(expect.objectContaining({ id: paid.paymentId }));
      expect(await paymentRow(paid.paymentId)).toMatchObject({
        status: 'SUCCEEDED',
        providerTxnId: '99887766',
      });
      expect(await apptStatus(paid.appointmentId)).toBe('CONFIRMED');
      expect((await paymentRow(unpaid.paymentId)).status).toBe('EXPIRED');
      expect(await apptStatus(lostHold.appointmentId)).toBe('EXPIRED');
      expect((await paymentRow(lostHold.paymentId)).status).toBe('EXPIRED');

      // Idempotent: a second run changes nothing for these.
      await reconcile.run();
      expect((await paymentRow(paid.paymentId)).status).toBe('SUCCEEDED');
      expect((await paymentRow(unpaid.paymentId)).status).toBe('EXPIRED');
    });
  });
});
