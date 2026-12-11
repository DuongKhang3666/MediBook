/**
 * Stripe (PaymentIntent + webhook) through the shared payments core (SYSTEM_DESIGN 8.4, 8.5)
 * against the dev Postgres + Redis. The Stripe client is a fake whose API calls are in-memory;
 * webhook payloads are signed offline with the real SDK (`generateTestHeaderString`), so nothing
 * leaves the machine. The app runs with `rawBody: true`, as main.ts does.
 */
import './slots/worker-off';
import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@medibook/shared';
import { type Queue } from 'bullmq';
import { fromZonedTime } from 'date-fns-tz';
import type Redis from 'ioredis';
import Stripe from 'stripe';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { expireHoldJobId, QueueName, refundJobId } from '../src/infra/queue/queue.constants';
import { REDIS } from '../src/infra/redis/redis.module';
import { TokenService } from '../src/modules/auth/token.service';
import { AppointmentLifecycleService } from '../src/modules/booking/appointment-lifecycle.service';
import { patientHoldKey } from '../src/modules/booking/booking-ids';
import { NotificationEventsProducer } from '../src/modules/notifications/notification-events';
import { PaymentReconcileService } from '../src/modules/payments/payment-reconcile.service';
import { PaymentRefundsService } from '../src/modules/payments/payment-refunds.service';
import { DEMO_CONFIG } from '../src/modules/payments/providers/demo/demo.config';
import { MOMO_CONFIG } from '../src/modules/payments/providers/momo/momo.config';
import {
  STRIPE_API_VERSION,
  STRIPE_CLIENT,
  STRIPE_CONFIG,
  type StripeConfig,
} from '../src/modules/payments/providers/stripe/stripe.config';
import { VNPAY_CONFIG } from '../src/modules/payments/providers/vnpay/vnpay.config';
import { addDays, clinicDateOf } from '../src/modules/slots/slot-computation';
import { slotHoldKey } from '../src/modules/slots/slot-hold';
import { deleteTestUsers, TEST_EMAIL_DOMAIN, uniqueEmail } from './utils/auth-app';

const TZ = 'Asia/Ho_Chi_Minh';
const SUITE_START = new Date();
const FEE = 320_000;
/** Five days ahead: clear of the other booking/payment suites' days. */
const D = addDays(clinicDateOf(new Date(), TZ), 5);
const local = (hhmm: string): Date => fromZonedTime(`${D}T${hhmm}:00`, TZ);

const STRIPE: StripeConfig = {
  secretKey: 'sk_test_e2e_only_not_a_real_key',
  webhookSecret: 'whsec_e2e_only_secret_0123456789',
};
const sdk = new Stripe(STRIPE.secretKey, { apiVersion: STRIPE_API_VERSION });
const EVT = `evt_e2e_${randomUUID().slice(0, 8)}_`;

interface TestUser {
  userId: string;
  token: string;
}

interface PaidSetup {
  appointmentId: string;
  slotId: string;
  paymentId: string;
  txnRef: string;
  intentId: string;
}

/** In-memory Stripe: PaymentIntents and refunds, plus the real (offline) webhooks helper. */
function createFakeStripe() {
  const intents = new Map<string, Stripe.PaymentIntent>();
  const refunds = new Map<string, Stripe.Refund[]>();
  /** Status the next created refund gets. */
  const state = { refundStatus: 'succeeded' as Stripe.Refund['status'] };
  let seq = 0;
  const api = {
    paymentIntents: {
      create: jest.fn((params: Stripe.PaymentIntentCreateParams): Promise<Stripe.PaymentIntent> => {
        const id = `pi_e2e_${Date.now()}_${seq++}`;
        const pi = {
          id,
          object: 'payment_intent',
          amount: params.amount,
          amount_received: 0,
          currency: params.currency,
          status: 'requires_payment_method',
          client_secret: `${id}_secret_e2e`,
          metadata: params.metadata ?? {},
          last_payment_error: null,
          latest_charge: null,
        } as unknown as Stripe.PaymentIntent;
        intents.set(id, pi);
        return Promise.resolve(pi);
      }),
      retrieve: jest.fn((id: string) => {
        const pi = intents.get(id);
        return pi
          ? Promise.resolve(pi)
          : Promise.reject(
              Object.assign(new Error('No such payment_intent'), {
                type: 'StripeInvalidRequestError',
                code: 'resource_missing',
                statusCode: 404,
              }),
            );
      }),
      cancel: jest.fn((id: string) => {
        const pi = intents.get(id)!;
        if (pi.status === 'succeeded' || pi.status === 'processing') {
          return Promise.reject(
            Object.assign(new Error('cannot cancel'), {
              type: 'StripeInvalidRequestError',
              code: 'payment_intent_unexpected_state',
              statusCode: 400,
            }),
          );
        }
        pi.status = 'canceled';
        return Promise.resolve(pi);
      }),
    },
    refunds: {
      create: jest.fn((params: Stripe.RefundCreateParams) => {
        const refund = {
          id: `re_e2e_${seq++}`,
          object: 'refund',
          amount: params.amount,
          currency: 'vnd',
          payment_intent: params.payment_intent,
          status: state.refundStatus,
        } as unknown as Stripe.Refund;
        const list = refunds.get(String(params.payment_intent)) ?? [];
        refunds.set(String(params.payment_intent), [...list, refund]);
        return Promise.resolve(refund);
      }),
      list: jest.fn((params: Stripe.RefundListParams) =>
        Promise.resolve({ data: refunds.get(String(params.payment_intent)) ?? [] }),
      ),
    },
    webhooks: sdk.webhooks,
  };
  return { api, intents, refunds, state, client: api as unknown as Stripe };
}

describe('Payments + Stripe (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let bookingQueue: Queue;
  let paymentQueue: Queue;
  let tokens: TokenService;
  let lifecycle: AppointmentLifecycleService;
  let doctorId: string;
  let otherDoctorId: string;
  let patients: TestUser[];
  let nextMinute = 0;
  let eventSeq = 0;
  const fake = createFakeStripe();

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

  async function holdAndPay(p: TestUser, slotId?: string): Promise<PaidSetup> {
    const slot = slotId ? { id: slotId } : await newSlot();
    const appointmentId = await hold(p, slot.id);
    const res = await http()
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${p.token}`)
      .send({ appointmentId, provider: 'STRIPE' });
    expect(res.status).toBe(201);
    const paymentId = (res.body as { data: { paymentId: string } }).data.paymentId;
    const row = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    return {
      appointmentId,
      slotId: slot.id,
      paymentId,
      txnRef: row.txnRef,
      intentId: row.providerTxnId!,
    };
  }

  /** Moves the fake intent to `status` and returns it as the webhook's data.object. */
  function intentAs(
    s: PaidSetup,
    status: Stripe.PaymentIntent.Status,
    over: Partial<Stripe.PaymentIntent> = {},
  ): Stripe.PaymentIntent {
    const pi = fake.intents.get(s.intentId)!;
    Object.assign(pi, { status, ...over });
    if (status === 'succeeded' && over.amount_received === undefined) {
      pi.amount_received = pi.amount;
    }
    return { ...pi };
  }

  function eventJson(type: string, object: object, id = `${EVT}${eventSeq++}`): string {
    return JSON.stringify({
      id,
      object: 'event',
      api_version: STRIPE_API_VERSION,
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      type,
      data: { object },
    });
  }

  const webhook = (payload: string, secret = STRIPE.webhookSecret) =>
    http()
      .post('/api/v1/payments/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', sdk.webhooks.generateTestHeaderString({ payload, secret }))
      .send(payload);

  const paymentRow = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id } });
  const apptStatus = async (id: string) =>
    (await prisma.appointment.findUniqueOrThrow({ where: { id }, select: { status: true } }))
      .status;
  const slotStatus = async (id: string) =>
    (await prisma.slot.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
  const eventsFor = (paymentIntent: string) =>
    prisma.webhookEvent.findMany({
      where: { provider: 'STRIPE', payload: { path: ['paymentIntent'], equals: paymentIntent } },
    });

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
      .overrideProvider(STRIPE_CONFIG)
      .useValue(STRIPE)
      .overrideProvider(STRIPE_CLIENT)
      .useValue(fake.client)
      // Independent of the developer's .env: only Stripe is configured in this suite.
      .overrideProvider(VNPAY_CONFIG)
      .useValue(null)
      .overrideProvider(MOMO_CONFIG)
      .useValue(null)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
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
        email: uniqueEmail('stripe-doctor'),
        fullName: 'BS Kiểm Thử Stripe',
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: { create: { specialtyId: specialty.id, title: 'BS', consultationFee: FEE } },
      },
      select: { doctorProfile: { select: { id: true } } },
    });
    doctorId = doctorUser.doctorProfile!.id;
    const otherDoctor = await prisma.user.create({
      data: {
        email: uniqueEmail('stripe-doctor2'),
        fullName: 'BS Kiểm Thử Stripe 2',
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: { create: { specialtyId: specialty.id, title: 'BS', consultationFee: FEE } },
      },
      select: { doctorProfile: { select: { id: true } } },
    });
    otherDoctorId = otherDoctor.doctorProfile!.id;
    patients = await Promise.all(
      Array.from({ length: 5 }, (_, i) => createUser(Role.PATIENT, `stripe-p${i}`)),
    );
  });

  afterAll(async () => {
    if (prisma) await cleanup();
    if (app) await app.close();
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
        provider: 'STRIPE',
        OR: [
          { eventKey: { startsWith: 'evt_e2e_' } },
          // Rejected deliveries of this run (their payload is only a whitelist + caller IP).
          { signatureValid: false, createdAt: { gte: SUITE_START } },
        ],
      },
    });
    await prisma.payment.deleteMany({ where: { appointmentId: { in: appts.map((a) => a.id) } } });
    await prisma.appointment.deleteMany({ where: { id: { in: appts.map((a) => a.id) } } });
    await deleteTestUsers(prisma);
  }

  it('GET /payments/providers lists Stripe when it is configured', async () => {
    const res = await http().get('/api/v1/payments/providers');
    expect(res.body).toEqual({ data: { providers: ['STRIPE'] } });
  });

  it('POST /payments (STRIPE) creates a VND PaymentIntent and returns its clientSecret', async () => {
    const s = await holdAndPay(patients[0]!);
    const row = await paymentRow(s.paymentId);
    expect(row).toMatchObject({ status: 'PENDING', provider: 'STRIPE', amount: FEE, payUrl: null });
    expect(s.intentId).toMatch(/^pi_e2e_/);
    const [params, opts] = fake.api.paymentIntents.create.mock.calls.at(-1)! as unknown as [
      Stripe.PaymentIntentCreateParams,
      Stripe.RequestOptions,
    ];
    expect(params).toMatchObject({
      amount: FEE,
      currency: 'vnd',
      automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
      metadata: { paymentId: s.paymentId, txnRef: s.txnRef, appointmentId: s.appointmentId },
    });
    expect(opts).toEqual({ idempotencyKey: s.txnRef });

    const read = await http()
      .get(`/api/v1/payments/${s.paymentId}`)
      .set('Authorization', `Bearer ${patients[0]!.token}`);
    expect(read.status).toBe(200);
    expect(read.body.data).toMatchObject({ id: s.paymentId, status: 'PENDING' });
  });

  describe('POST /payments/stripe/webhook', () => {
    it('payment_intent.succeeded -> 200, CONFIRMED/BOOKED/SUCCEEDED; same event id -> once', async () => {
      const s = await holdAndPay(patients[0]!);
      const payload = eventJson('payment_intent.succeeded', intentAs(s, 'succeeded'));
      const res = await webhook(payload);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: true });
      const row = await paymentRow(s.paymentId);
      expect(row).toMatchObject({ status: 'SUCCEEDED', providerTxnId: s.intentId });
      expect(row.paidAt).not.toBeNull();
      expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
      expect(await slotStatus(s.slotId)).toBe('BOOKED');
      expect(await eventsFor(s.intentId)).toHaveLength(1);

      // Stripe re-delivers with the same event id: acknowledged, processed once.
      expect((await webhook(payload)).status).toBe(200);
      const again = await Promise.all(Array.from({ length: 4 }, () => webhook(payload)));
      expect(again.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect(await eventsFor(s.intentId)).toHaveLength(1);
      expect((await paymentRow(s.paymentId)).updatedAt).toEqual(row.updatedAt);

      // A refund made in the Stripe dashboard is mirrored (REFUNDED), once.
      const refunded = eventJson('charge.refunded', {
        id: `ch_e2e_${s.intentId}`,
        object: 'charge',
        payment_intent: s.intentId,
        amount_refunded: FEE,
        currency: 'vnd',
      });
      expect((await webhook(refunded)).status).toBe(200);
      expect(await paymentRow(s.paymentId)).toMatchObject({
        status: 'REFUNDED',
        refundedAmount: FEE,
      });
      expect((await webhook(refunded)).status).toBe(200);
      expect((await paymentRow(s.paymentId)).refundedAmount).toBe(FEE);
    });

    it('bad or missing signature -> 400 INVALID_SIGNATURE + audit row; nothing changes', async () => {
      const s = await holdAndPay(patients[1]!);
      const payload = eventJson('payment_intent.succeeded', intentAs(s, 'succeeded'));
      const before = await prisma.webhookEvent.count({
        where: { provider: 'STRIPE', signatureValid: false },
      });
      const forged = await webhook(payload, 'whsec_not_the_secret');
      expect(forged.status).toBe(400);
      expect(forged.body.error.code).toBe('INVALID_SIGNATURE');
      const unsigned = await http()
        .post('/api/v1/payments/stripe/webhook')
        .set('Content-Type', 'application/json')
        .send(payload);
      expect(unsigned.status).toBe(400);
      // Signed, then altered in transit.
      const header = sdk.webhooks.generateTestHeaderString({
        payload,
        secret: STRIPE.webhookSecret,
      });
      const tampered = await http()
        .post('/api/v1/payments/stripe/webhook')
        .set('Content-Type', 'application/json')
        .set('Stripe-Signature', header)
        .send(payload.replace(`"amount_received":${FEE}`, '"amount_received":1'));
      expect(tampered.status).toBe(400);
      expect(
        await prisma.webhookEvent.count({ where: { provider: 'STRIPE', signatureValid: false } }),
      ).toBe(before + 3);
      // Rejected deliveries keep no body: only a note and the caller IP.
      const audit = await prisma.webhookEvent.findFirstOrThrow({
        where: { provider: 'STRIPE', signatureValid: false },
        orderBy: { createdAt: 'desc' },
      });
      expect(Object.keys(audit.payload as object).sort()).toEqual(['ip', 'note']);
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
      // Leave the fake intent payable again for later tests on this patient.
      intentAs(s, 'requires_payment_method', { amount_received: 0 });
    });

    it('amount_received != Payment.amount -> 400 PAYMENT_AMOUNT_MISMATCH; nothing changes', async () => {
      const s = await holdAndPay(patients[1]!);
      const res = await webhook(
        eventJson(
          'payment_intent.succeeded',
          intentAs(s, 'succeeded', { amount_received: FEE - 1000 }),
        ),
      );
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PAYMENT_AMOUNT_MISMATCH');
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
    });

    it('cross-checks metadata against the Payment: foreign intent id or unknown payment -> 200, no change', async () => {
      const s = await holdAndPay(patients[1]!);
      const pi = intentAs(s, 'succeeded');
      const foreignIntent = await webhook(
        eventJson('payment_intent.succeeded', { ...pi, id: 'pi_e2e_someone_else' }),
      );
      expect(foreignIntent.status).toBe(200);
      const wrongTxnRef = await webhook(
        eventJson('payment_intent.succeeded', {
          ...pi,
          metadata: { ...pi.metadata, txnRef: 'MBNOTTHISONE' },
        }),
      );
      expect(wrongTxnRef.status).toBe(200);
      const unknown = await webhook(
        eventJson('payment_intent.succeeded', {
          ...pi,
          metadata: { ...pi.metadata, paymentId: randomUUID() },
        }),
      );
      expect(unknown.status).toBe(200);
      expect((await paymentRow(s.paymentId)).status).toBe('PENDING');
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');
    });

    it('ignores other event types without recording them', async () => {
      const before = await prisma.webhookEvent.count({ where: { provider: 'STRIPE' } });
      const res = await webhook(
        eventJson('customer.created', { id: 'cus_e2e', object: 'customer' }),
      );
      expect(res.status).toBe(200);
      expect(await prisma.webhookEvent.count({ where: { provider: 'STRIPE' } })).toBe(before);
    });

    it('payment_failed -> FAILED; a retry with another card on the same intent still confirms', async () => {
      const s = await holdAndPay(patients[2]!);
      const failed = intentAs(s, 'requires_payment_method', {
        last_payment_error: {
          type: 'card_error',
          code: 'card_declined',
          decline_code: 'generic_decline',
        } as Stripe.PaymentIntent.LastPaymentError,
      });
      expect((await webhook(eventJson('payment_intent.payment_failed', failed))).status).toBe(200);
      expect(await paymentRow(s.paymentId)).toMatchObject({
        status: 'FAILED',
        failureReason: 'STRIPE_generic_decline',
      });
      expect(await apptStatus(s.appointmentId)).toBe('PENDING_PAYMENT');

      const ok = intentAs(s, 'succeeded', { last_payment_error: null });
      expect((await webhook(eventJson('payment_intent.succeeded', ok))).status).toBe(200);
      expect((await paymentRow(s.paymentId)).status).toBe('SUCCEEDED');
      expect(await apptStatus(s.appointmentId)).toBe('CONFIRMED');
    });

    it('late success after expiry with the slot taken -> REFUND_PENDING + refund job', async () => {
      const [, , p2, p3] = patients;
      const s = await holdAndPay(p2!);
      await expire(s.appointmentId);
      expect((await paymentRow(s.paymentId)).status).toBe('EXPIRED');
      const other = await hold(p3!, s.slotId);

      const res = await webhook(eventJson('payment_intent.succeeded', intentAs(s, 'succeeded')));
      expect(res.status).toBe(200);
      expect(await paymentRow(s.paymentId)).toMatchObject({
        status: 'REFUND_PENDING',
        failureReason: 'SLOT_CONFLICT',
      });
      expect(await apptStatus(s.appointmentId)).toBe('EXPIRED');
      expect(await apptStatus(other)).toBe('PENDING_PAYMENT');
      const job = await paymentQueue.getJob(refundJobId(s.paymentId));
      expect(job?.data).toEqual({ paymentId: s.paymentId, amount: FEE, reason: 'SLOT_CONFLICT' });
      await paymentQueue.remove(refundJobId(s.paymentId));
      // Release p3's hold for the next test.
      await http()
        .delete(`/api/v1/appointments/${other}/hold`)
        .set('Authorization', `Bearer ${p3!.token}`);
    });
  });

  describe('reconcile: cancelling abandoned intents', () => {
    it('cancels the intent of an expired hold, but never a succeeded one', async () => {
      const reconcile = app.get(PaymentReconcileService);
      const p = patients[3]!;
      const s = await holdAndPay(p);
      await expire(s.appointmentId);
      const expired = await paymentRow(s.paymentId);
      expect(expired.status).toBe('EXPIRED');
      await expect(reconcile.cancelIfAbandoned(expired)).resolves.toBe('CANCELLED');
      expect(fake.intents.get(s.intentId)!.status).toBe('canceled');
      // Marked, so the sweep never queries it again; a direct re-check finds it void.
      expect((await paymentRow(s.paymentId)).failureReason).toBe('STRIPE_CANCELED');
      await expect(reconcile.cancelIfAbandoned(expired)).resolves.toBe('VOID');

      // Paid after the hold expired: settled like a webhook (slot still free -> CONFIRMED).
      const s2 = await holdAndPay(p);
      await expire(s2.appointmentId);
      intentAs(s2, 'succeeded');
      fake.api.paymentIntents.cancel.mockClear();
      await expect(reconcile.cancelIfAbandoned(await paymentRow(s2.paymentId))).resolves.toBe(
        'SETTLED',
      );
      expect(fake.api.paymentIntents.cancel).not.toHaveBeenCalled();
      expect((await paymentRow(s2.paymentId)).status).toBe('SUCCEEDED');
      expect(await apptStatus(s2.appointmentId)).toBe('CONFIRMED');
    });
  });

  describe('late success overlapping another confirmed visit', () => {
    it('-> REFUND_PENDING (APPOINTMENT_OVERLAP), A stays EXPIRED; pending refund until Stripe confirms', async () => {
      const p = patients[4]!;
      const publish = jest.spyOn(app.get(NotificationEventsProducer), 'publish');
      // A with doctor 1, abandoned (hold expired) while the IPN is still in flight.
      const a = await holdAndPay(p);
      await expire(a.appointmentId);
      // Meanwhile B with doctor 2 at the same time: booked and paid.
      const slotA = await prisma.slot.findUniqueOrThrow({ where: { id: a.slotId } });
      const slotB = await prisma.slot.create({
        data: { doctorId: otherDoctorId, startAt: slotA.startAt, endAt: slotA.endAt },
        select: { id: true },
      });
      const b = await holdAndPay(p, slotB.id);
      expect(
        (await webhook(eventJson('payment_intent.succeeded', intentAs(b, 'succeeded')))).status,
      ).toBe(200);
      expect(await apptStatus(b.appointmentId)).toBe('CONFIRMED');

      // A's late success: A's slot is still free, but the patient is busy then.
      const res = await webhook(eventJson('payment_intent.succeeded', intentAs(a, 'succeeded')));
      expect(res.status).toBe(200);
      expect(await paymentRow(a.paymentId)).toMatchObject({
        status: 'REFUND_PENDING',
        failureReason: 'APPOINTMENT_OVERLAP',
      });
      expect(await apptStatus(a.appointmentId)).toBe('EXPIRED');
      expect(await slotStatus(a.slotId)).toBe('AVAILABLE');
      expect(await apptStatus(b.appointmentId)).toBe('CONFIRMED');
      const job = await paymentQueue.getJob(refundJobId(a.paymentId));
      expect(job?.data).toEqual({
        paymentId: a.paymentId,
        amount: FEE,
        reason: 'APPOINTMENT_OVERLAP',
      });
      await paymentQueue.remove(refundJobId(a.paymentId));

      // process-refund: Stripe accepts the refund as `pending` -> payment stays REFUND_PENDING.
      const refundsService = app.get(PaymentRefundsService);
      fake.state.refundStatus = 'pending';
      await expect(refundsService.processRefund(job!.data)).resolves.toBe('PENDING');
      expect((await paymentRow(a.paymentId)).status).toBe('REFUND_PENDING');
      // A re-run sees the pending refund at Stripe and does not refund again.
      await expect(refundsService.processRefund(job!.data)).resolves.toBe('PENDING');
      expect(fake.refunds.get(a.intentId)).toHaveLength(1);

      // refund.failed -> admin action, payment unchanged; redelivery is a duplicate.
      const refund = fake.refunds.get(a.intentId)![0]!;
      const failed = eventJson('refund.failed', {
        ...refund,
        status: 'failed',
        failure_reason: 'unknown',
      });
      expect((await webhook(failed)).status).toBe(200);
      expect((await webhook(failed)).status).toBe(200);
      expect((await paymentRow(a.paymentId)).status).toBe('REFUND_PENDING');

      // charge.refunded with the full amount -> REFUNDED.
      const done = eventJson('charge.refunded', {
        id: `ch_e2e_${a.intentId}`,
        object: 'charge',
        payment_intent: a.intentId,
        amount_refunded: FEE,
        currency: 'vnd',
      });
      expect((await webhook(done)).status).toBe(200);
      expect(await paymentRow(a.paymentId)).toMatchObject({
        status: 'REFUNDED',
        refundedAmount: FEE,
      });
      fake.state.refundStatus = 'succeeded';
      // Domain events for the notification module, published after commit.
      expect(publish).toHaveBeenCalledWith({ event: 'refund-requested', paymentId: a.paymentId });
      expect(publish).toHaveBeenCalledWith({ event: 'payment-refunded', paymentId: a.paymentId });
      publish.mockRestore();
    });
  });

  it('rate limits the webhook per caller IP (429)', async () => {
    expect((await webhook(eventJson('customer.created', { id: 'cus_rl' }))).status).toBe(200);
    const keys = await redis.keys('ratelimit:ipn:STRIPE:*');
    expect(keys.length).toBeGreaterThan(0);
    await Promise.all(keys.map((k) => redis.set(k, '120', 'EX', 60)));
    const limited = await webhook(eventJson('customer.created', { id: 'cus_rl2' }));
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('TOO_MANY_REQUESTS');
    await redis.del(...keys);
  });
});
