/**
 * Booking engine (SYSTEM_DESIGN 6.3 - 6.7, 7) against the dev Postgres + Redis: hold, the three
 * double-booking layers, release, expiry, confirmation, the read endpoints and Socket.IO events.
 * Test doctors/patients use TEST_EMAIL_DOMAIN; their slots, appointments, Redis keys and jobs are
 * removed in afterAll.
 */
import './slots/worker-off';
import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@medibook/shared';
import { type Queue } from 'bullmq';
import { fromZonedTime } from 'date-fns-tz';
import type Redis from 'ioredis';
import { randomBytes } from 'node:crypto';
import { type AddressInfo } from 'node:net';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { expireHoldJobId, noShowJobId, QueueName } from '../src/infra/queue/queue.constants';
import { RATE_LIMIT_PREFIX } from '../src/common/rate-limit/rate-limiter.service';
import { REDIS } from '../src/infra/redis/redis.module';
import { TokenService } from '../src/modules/auth/token.service';
import { AppointmentLifecycleService } from '../src/modules/booking/appointment-lifecycle.service';
import { patientHoldKey } from '../src/modules/booking/booking-ids';
import { addDays, clinicDateOf } from '../src/modules/slots/slot-computation';
import {
  SOCKET_RATE_LIMITS,
  type SocketRateLimits,
} from '../src/modules/realtime/socket-rate-limit';
import { patientHoldValue, slotHoldKey } from '../src/modules/slots/slot-hold';
import { deleteTestUsers, SEED_ACCOUNTS, TEST_EMAIL_DOMAIN, uniqueEmail } from './utils/auth-app';

const TZ = 'Asia/Ho_Chi_Minh';
const FEE = 300_000;
const HOLD_TTL_MS = 600_000;
const GRACE_MS = 120_000;
const CONCURRENCY = 100;
/** Two days ahead: far from the 30-minute lead time, well inside the 30-day horizon. */
const D = addDays(clinicDateOf(new Date(), TZ), 2);
const local = (hhmm: string, date = D): Date => fromZonedTime(`${date}T${hhmm}:00`, TZ);

interface TestUser {
  userId: string;
  token: string;
}
interface TestPatient extends TestUser {
  patientId: string;
}

describe('Booking (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let queue: Queue;
  let tokens: TokenService;
  let lifecycle: AppointmentLifecycleService;
  let baseUrl: string;
  let doctor: TestUser & { doctorId: string };
  let otherDoctorId: string;
  let patients: TestPatient[];
  let nextMinute = 0;
  const sockets: ClientSocket[] = [];

  const http = () => request(app.getHttpServer());
  const hold = (p: TestUser, slotId: string, reason?: string) =>
    http()
      .post('/api/v1/appointments/hold')
      .set('Authorization', `Bearer ${p.token}`)
      .send({ slotId, reason });
  const release = (p: TestUser, appointmentId: string) =>
    http()
      .delete(`/api/v1/appointments/${appointmentId}/hold`)
      .set('Authorization', `Bearer ${p.token}`);
  const liveAppointments = (slotId: string) =>
    prisma.appointment.count({
      where: {
        slotId,
        status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED'] },
      },
    });

  /** A fresh slot of the main test doctor on day D (each test gets its own time). */
  async function newSlot(opts: { doctorId?: string; startAt?: Date } = {}) {
    let startAt = opts.startAt;
    if (!startAt) {
      startAt = new Date(local('07:00').getTime() + nextMinute * 60_000);
      nextMinute += 30;
    }
    return prisma.slot.create({
      data: {
        doctorId: opts.doctorId ?? doctor.doctorId,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
      },
      select: { id: true, doctorId: true, startAt: true, endAt: true },
    });
  }

  async function createUser(role: Role, label: string) {
    const user = await prisma.user.create({
      data: {
        email: uniqueEmail(label),
        fullName: `E2E ${label}`,
        role,
        emailVerifiedAt: new Date(),
        ...(role === Role.PATIENT ? { patientProfile: { create: {} } } : {}),
      },
      select: {
        id: true,
        role: true,
        tokenVersion: true,
        patientProfile: { select: { id: true } },
      },
    });
    return {
      userId: user.id,
      patientId: user.patientProfile?.id ?? '',
      token: tokens.signAccessToken(user),
    };
  }

  async function createDoctor(label: string) {
    const specialty = await prisma.specialty.findFirstOrThrow({ select: { id: true } });
    const user = await prisma.user.create({
      data: {
        email: uniqueEmail(label),
        fullName: 'BS Kiểm Thử Booking',
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: {
          create: { specialtyId: specialty.id, title: 'BS', consultationFee: FEE },
        },
      },
      select: { id: true, role: true, tokenVersion: true, doctorProfile: { select: { id: true } } },
    });
    return {
      userId: user.id,
      doctorId: user.doctorProfile!.id,
      token: tokens.signAccessToken(user),
    };
  }

  function connect(
    nsp: string,
    auth?: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ): ClientSocket {
    const socket = io(`${baseUrl}${nsp}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth,
      extraHeaders,
    });
    sockets.push(socket);
    return socket;
  }

  function nextEvent<T>(socket: ClientSocket, event: string, timeoutMs = 3000): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`No "${event}" within ${timeoutMs}ms`)),
        timeoutMs,
      );
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });
  }

  async function subscribeBooking(date = D, doctorId = doctor.doctorId): Promise<ClientSocket> {
    const socket = connect('/booking');
    await nextEvent(socket, 'connect');
    const ack: unknown = await socket.timeout(3000).emitWithAck('booking:subscribe', {
      doctorId,
      date,
    });
    expect(ack).toEqual({ ok: true });
    return socket;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    prisma = app.get(PrismaService);
    redis = app.get<Redis>(REDIS);
    queue = app.get<Queue>(getQueueToken(QueueName.BOOKING));
    tokens = app.get(TokenService);
    lifecycle = app.get(AppointmentLifecycleService);

    await cleanup();
    doctor = await createDoctor('booking-doctor');
    otherDoctorId = (await createDoctor('booking-doctor2')).doctorId;
    patients = [];
    for (let i = 0; i < CONCURRENCY; i += 25) {
      const batch = await Promise.all(
        Array.from({ length: Math.min(25, CONCURRENCY - i) }, (_, j) =>
          createUser(Role.PATIENT, `booking-p${i + j}`),
        ),
      );
      patients.push(...batch);
    }
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    if (prisma) await cleanup();
    if (app) await app.close();
  });

  /** Appointments (FK RESTRICT), Redis keys and expire jobs of test users, then the users. */
  async function cleanup(): Promise<void> {
    const testEmail = { endsWith: `@${TEST_EMAIL_DOMAIN}` };
    const appts = await prisma.appointment.findMany({
      where: {
        OR: [
          { patient: { user: { email: testEmail } } },
          { doctor: { user: { email: testEmail } } },
        ],
      },
      select: { id: true, slotId: true, patient: { select: { userId: true } } },
    });
    await Promise.all(appts.map((a) => queue.remove(expireHoldJobId(a.id)).catch(() => 0)));
    const slots = await prisma.slot.findMany({
      where: { doctor: { user: { email: testEmail } } },
      select: { id: true },
    });
    const users = await prisma.user.findMany({ where: { email: testEmail }, select: { id: true } });
    const keys = [
      ...slots.map((s) => slotHoldKey(s.id)),
      ...users.map((u) => patientHoldKey(u.id)),
    ];
    for (let i = 0; i < keys.length; i += 500) await redis.del(...keys.slice(i, i + 500));
    await prisma.payment.deleteMany({ where: { appointmentId: { in: appts.map((a) => a.id) } } });
    await prisma.appointment.deleteMany({ where: { id: { in: appts.map((a) => a.id) } } });
    await deleteTestUsers(prisma);
  }

  describe('POST /appointments/hold', () => {
    it('holds a slot: Redis key with TTL + GRACE, PENDING_PAYMENT row, expire job, slot:held', async () => {
      const [p] = patients;
      const slot = await newSlot();
      const watcher = await subscribeBooking();
      const held = nextEvent<Record<string, unknown>>(watcher, 'slot:held');
      const before = Date.now();

      const res = await hold(p!, slot.id, '  Đau đầu  ');
      expect(res.status).toBe(201);
      const body = res.body.data as {
        appointmentId: string;
        holdExpiresAt: string;
        serverNow: string;
      };
      const serverNow = new Date(body.serverNow).getTime();
      expect(serverNow).toBeGreaterThanOrEqual(before - 1000);
      // The patient sees HOLD_TTL only; the server keeps the slot GRACE longer.
      expect(new Date(body.holdExpiresAt).getTime() - serverNow).toBe(HOLD_TTL_MS);

      const key = slotHoldKey(slot.id);
      expect(await redis.get(key)).toBe(patientHoldValue(body.appointmentId, p!.userId));
      const pttl = await redis.pttl(key);
      expect(pttl).toBeGreaterThan(HOLD_TTL_MS + GRACE_MS - 10_000);
      expect(pttl).toBeLessThanOrEqual(HOLD_TTL_MS + GRACE_MS);
      expect(await redis.get(patientHoldKey(p!.userId))).toBe(body.appointmentId);

      const appt = await prisma.appointment.findUniqueOrThrow({
        where: { id: body.appointmentId },
      });
      expect(appt).toMatchObject({
        status: 'PENDING_PAYMENT',
        patientId: p!.patientId,
        doctorId: doctor.doctorId,
        priceAtBooking: FEE,
        reason: 'Đau đầu',
      });
      expect(appt.code).toMatch(/^MB[A-Z2-9]{8}$/);
      expect(appt.holdExpiresAt?.toISOString()).toBe(body.holdExpiresAt);

      const job = await queue.getJob(expireHoldJobId(body.appointmentId));
      expect(job?.name).toBe('expire-hold');
      expect(job?.data).toEqual({ appointmentId: body.appointmentId });
      expect(job?.opts.delay).toBe(HOLD_TTL_MS + GRACE_MS);

      // No patient data in slot events.
      expect(await held).toEqual({ slotId: slot.id, holdExpiresAt: body.holdExpiresAt });

      const grid = await http()
        .get(`/api/v1/doctors/${doctor.doctorId}/slots`)
        .query({ date: D })
        .set('Authorization', `Bearer ${p!.token}`)
        .expect(200);
      const view = (grid.body.data.slots as { id: string }[]).find((s) => s.id === slot.id);
      expect(view).toMatchObject({ status: 'HELD', heldByMe: true });

      // Clicking the same slot again returns the same live hold.
      const again = await hold(p!, slot.id);
      expect(again.status).toBe(201);
      expect(again.body.data.appointmentId).toBe(body.appointmentId);
    });

    it(`${CONCURRENCY} concurrent holds on one slot: exactly one 201, the rest 409`, async () => {
      const slot = await newSlot();
      const results = await Promise.all(patients.map((p) => hold(p, slot.id)));
      const created = results.filter((r) => r.status === 201);
      const conflicts = results.filter((r) => r.status === 409);
      expect(created).toHaveLength(1);
      expect(conflicts).toHaveLength(CONCURRENCY - 1);
      expect(conflicts.every((r) => r.body.error.code === 'SLOT_ALREADY_HELD')).toBe(true);
      expect(await liveAppointments(slot.id)).toBe(1);
    });

    it('Redis flushed mid-hold: the partial unique index still rejects every other hold', async () => {
      const slot = await newSlot();
      const [owner, ...others] = patients.slice(10, 31);
      expect((await hold(owner!, slot.id)).status).toBe(201);

      await redis.del(slotHoldKey(slot.id)); // simulate FLUSHALL / failover for this slot
      const results = await Promise.all(others.map((p) => hold(p, slot.id)));
      expect(results.map((r) => r.status)).toEqual(others.map(() => 409));
      expect(results.every((r) => r.body.error.code === 'SLOT_ALREADY_HELD')).toBe(true);
      expect(await liveAppointments(slot.id)).toBe(1);
      // Losers removed their own Redis value (compare-and-delete).
      expect(await redis.get(slotHoldKey(slot.id))).toBeNull();
    });

    it("a new hold replaces the patient's previous one (one hold per patient)", async () => {
      const p = patients[40]!;
      const first = await newSlot();
      const second = await newSlot();
      const a = (await hold(p, first.id).expect(201)).body.data.appointmentId as string;
      const watcher = await subscribeBooking();
      const released = nextEvent<unknown>(watcher, 'slot:released');

      const b = (await hold(p, second.id).expect(201)).body.data.appointmentId as string;
      expect(await released).toEqual({ slotId: first.id });
      const old = await prisma.appointment.findUniqueOrThrow({ where: { id: a } });
      expect(old.status).toBe('CANCELLED');
      expect(old.cancelledById).toBe(p.userId);
      expect(await redis.get(slotHoldKey(first.id))).toBeNull();
      expect(await queue.getJob(expireHoldJobId(a))).toBeUndefined();
      expect(await redis.get(slotHoldKey(second.id))).toBe(patientHoldValue(b, p.userId));
      expect(await redis.get(patientHoldKey(p.userId))).toBe(b);
      expect(
        await prisma.appointment.count({
          where: { patientId: p.patientId, status: 'PENDING_PAYMENT' },
        }),
      ).toBe(1);
    });

    it('parallel holds of one patient on different slots leave a single live hold', async () => {
      const p = patients[41]!;
      const slots = await Promise.all([newSlot(), newSlot(), newSlot(), newSlot()]);
      const results = await Promise.all(slots.map((s) => hold(p, s.id)));
      expect(results.every((r) => r.status === 201)).toBe(true);
      expect(
        await prisma.appointment.count({
          where: { patientId: p.patientId, status: 'PENDING_PAYMENT' },
        }),
      ).toBe(1);
      // Wait for post-commit key cleanup, then only the surviving hold has a key.
      const live = await prisma.appointment.findFirstOrThrow({
        where: { patientId: p.patientId, status: 'PENDING_PAYMENT' },
      });
      const values = await redis.mget(...slots.map((s) => slotHoldKey(s.id)));
      expect(values.filter(Boolean)).toEqual([patientHoldValue(live.id, p.userId)]);
    });

    it('expires a stale PENDING_PAYMENT whose expire job never ran and notifies its patient', async () => {
      const slot = await newSlot();
      const staleOwner = connect('/notifications', { token: patients[42]!.token });
      await nextEvent(staleOwner, 'connect');
      const updated = nextEvent<unknown>(staleOwner, 'appointment:updated');
      const stale = await prisma.appointment.create({
        data: {
          code: `E2E${Date.now()}`,
          patientId: patients[42]!.patientId,
          doctorId: doctor.doctorId,
          slotId: slot.id,
          priceAtBooking: FEE,
          holdExpiresAt: new Date(Date.now() - HOLD_TTL_MS - GRACE_MS - 60_000),
        },
      });
      expect((await hold(patients[43]!, slot.id)).status).toBe(201);
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: stale.id } })).status).toBe(
        'EXPIRED',
      );
      expect(await updated).toEqual({ appointmentId: stale.id, status: 'EXPIRED' });
    });

    it('rejects BLOCKED, too-soon, unknown slots, overlaps and non-patients', async () => {
      const p = patients[44]!;
      const blocked = await newSlot();
      await prisma.slot.update({ where: { id: blocked.id }, data: { status: 'BLOCKED' } });
      const r1 = await hold(p, blocked.id);
      expect([r1.status, r1.body.error.code]).toEqual([409, 'SLOT_NOT_AVAILABLE']);

      const soon = await newSlot({
        startAt: new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 600_000),
      });
      const r2 = await hold(p, soon.id);
      expect([r2.status, r2.body.error.code]).toEqual([422, 'SLOT_TOO_SOON']);

      const r3 = await hold(p, 'c-does-not-exist');
      expect([r3.status, r3.body.error.code]).toEqual([404, 'NOT_FOUND']);

      // A CONFIRMED appointment with another doctor at the same time.
      const mine = await newSlot();
      const clash = await newSlot({ doctorId: otherDoctorId, startAt: mine.startAt });
      await prisma.appointment.create({
        data: {
          code: `E2E${Date.now()}O`,
          patientId: p.patientId,
          doctorId: otherDoctorId,
          slotId: clash.id,
          status: 'CONFIRMED',
          priceAtBooking: FEE,
        },
      });
      const watcher = await subscribeBooking();
      const released = nextEvent<unknown>(watcher, 'slot:released');
      const r4 = await hold(p, mine.id);
      expect([r4.status, r4.body.error.code]).toEqual([409, 'APPOINTMENT_OVERLAP']);
      expect(await redis.get(slotHoldKey(mine.id))).toBeNull(); // rolled back + released
      // Announced, in case a release was suppressed while our key existed.
      expect(await released).toEqual({ slotId: mine.id });

      const r5 = await hold(doctor, mine.id);
      expect(r5.status).toBe(403);
      const r6 = await http().post('/api/v1/appointments/hold').send({ slotId: mine.id });
      expect(r6.status).toBe(401);
      const r7 = await hold(p, '');
      expect(r7.status).toBe(400);
      expect(await liveAppointments(mine.id)).toBe(0);
    });
  });

  describe('DELETE /appointments/:id/hold', () => {
    it('cancels the hold, expires pending payments, frees the slot; idempotent; owner only', async () => {
      const [p, stranger] = [patients[50]!, patients[51]!];
      const slot = await newSlot();
      const id = (await hold(p, slot.id).expect(201)).body.data.appointmentId as string;
      const payment = await prisma.payment.create({
        data: {
          appointmentId: id,
          provider: 'VNPAY',
          amount: FEE,
          txnRef: `E2E-${id}`,
          expiresAt: new Date(Date.now() + HOLD_TTL_MS),
        },
      });
      const notifications = connect('/notifications', { token: p.token });
      await nextEvent(notifications, 'connect');
      const updated = nextEvent<unknown>(notifications, 'appointment:updated');
      const watcher = await subscribeBooking();
      const released = nextEvent<unknown>(watcher, 'slot:released');

      // Someone else's hold looks like a missing one.
      const denied = await release(stranger, id);
      expect([denied.status, denied.body.error.code]).toEqual([404, 'NOT_FOUND']);
      expect((await release(p, 'c-unknown')).status).toBe(404);

      await release(p, id).expect(204);
      expect(await released).toEqual({ slotId: slot.id });
      expect(await updated).toEqual({ appointmentId: id, status: 'CANCELLED' });
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id } })).status).toBe(
        'CANCELLED',
      );
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe(
        'EXPIRED',
      );
      expect(await redis.get(slotHoldKey(slot.id))).toBeNull();
      expect(await redis.get(patientHoldKey(p.userId))).toBeNull();
      expect(await queue.getJob(expireHoldJobId(id))).toBeUndefined();

      await release(p, id).expect(204); // idempotent
      // The slot is free again for someone else.
      expect((await hold(stranger, slot.id)).status).toBe(201);
    });

    /** What the payments module's IPN does: lock the Payment row, then confirm (lock order). */
    async function ipn(
      paymentId: string,
      appointmentId: string,
      lockedFor = 0,
      onLocked?: () => void,
    ) {
      return prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;
          onLocked?.();
          if (lockedFor > 0) await new Promise((r) => setTimeout(r, lockedFor));
          const outcome = await lifecycle.confirmInTx(tx, appointmentId);
          await tx.payment.update({
            where: { id: paymentId },
            data: { status: outcome === 'CONFIRMED' ? 'SUCCEEDED' : 'REFUND_PENDING' },
          });
          return outcome;
        },
        { timeout: 15_000 },
      );
    }

    async function heldWithPayment(p: TestPatient) {
      const slot = await newSlot();
      const id = (await hold(p, slot.id).expect(201)).body.data.appointmentId as string;
      const payment = await prisma.payment.create({
        data: {
          appointmentId: id,
          provider: 'VNPAY',
          amount: FEE,
          txnRef: `E2E-${id}`,
          expiresAt: new Date(Date.now() + HOLD_TTL_MS),
        },
      });
      return { slot, id, paymentId: payment.id };
    }

    it('release racing an IPN that holds the Payment lock: no deadlock, the IPN wins', async () => {
      const p = patients[53]!;
      const { slot, id, paymentId } = await heldWithPayment(p);
      let locked!: () => void;
      const paymentLocked = new Promise<void>((r) => (locked = r));
      // The IPN keeps the Payment row locked for a while before confirming; the release starts
      // inside that window. With Appointment-before-Payment ordering this was a 40P01.
      const confirming = ipn(paymentId, id, 300, locked);
      await paymentLocked;
      const [outcome, rel] = await Promise.all([confirming, release(p, id)]);

      expect(outcome).toBe('CONFIRMED');
      expect([rel.status, rel.body.error?.code]).toEqual([409, 'APPOINTMENT_NOT_CANCELLABLE']);
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id } })).status).toBe(
        'CONFIRMED',
      );
      expect((await prisma.slot.findUniqueOrThrow({ where: { id: slot.id } })).status).toBe(
        'BOOKED',
      );
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } })).status).toBe(
        'SUCCEEDED',
      );
    });

    it('release and IPN fired together: exactly one outcome, consistent rows, never 40P01', async () => {
      for (let i = 0; i < 5; i++) {
        const p = patients[54 + i]!;
        const { slot, id, paymentId } = await heldWithPayment(p);
        const [outcome, rel] = await Promise.all([ipn(paymentId, id), release(p, id)]);
        const appt = await prisma.appointment.findUniqueOrThrow({ where: { id } });
        const slotRow = await prisma.slot.findUniqueOrThrow({ where: { id: slot.id } });
        const pay = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
        if (outcome === 'CONFIRMED') {
          expect(rel.status).toBe(409);
          expect([appt.status, slotRow.status, pay.status]).toEqual([
            'CONFIRMED',
            'BOOKED',
            'SUCCEEDED',
          ]);
        } else {
          expect(outcome).toBe('CONFLICT');
          expect(rel.status).toBe(204);
          // Release expired the PENDING payment first; the IPN then flagged it for refund.
          expect([appt.status, slotRow.status, pay.status]).toEqual([
            'CANCELLED',
            'AVAILABLE',
            'REFUND_PENDING',
          ]);
        }
      }
    });
  });

  describe('expire-hold', () => {
    it('expires an unpaid hold and emits slot:released; no-op on re-run or before due', async () => {
      const p = patients[52]!;
      const slot = await newSlot();
      const id = (await hold(p, slot.id).expect(201)).body.data.appointmentId as string;
      expect(await lifecycle.expireHold(id)).toBe('NOT_DUE');

      await prisma.appointment.update({
        where: { id },
        data: { holdExpiresAt: new Date(Date.now() - 1000) },
      });
      const watcher = await subscribeBooking();
      const released = nextEvent<unknown>(watcher, 'slot:released');
      expect(await lifecycle.expireHold(id)).toBe('EXPIRED');
      expect(await released).toEqual({ slotId: slot.id });
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id } })).status).toBe(
        'EXPIRED',
      );
      expect(await redis.get(slotHoldKey(slot.id))).toBeNull();
      expect(await lifecycle.expireHold(id)).toBe('NOOP');
    });
  });

  describe('mark-no-show', () => {
    it('CONFIRMED -> NO_SHOW only after endAt + 30 min; idempotent; skips checked-in', async () => {
      const [p, q] = [patients[90]!, patients[91]!];
      const confirmHeld = async (patient: TestUser) => {
        const slot = await newSlot();
        const id = (await hold(patient, slot.id).expect(201)).body.data.appointmentId as string;
        expect(await prisma.$transaction((tx) => lifecycle.confirmInTx(tx, id))).toBe('CONFIRMED');
        return { id, slot };
      };
      const a = await confirmHeld(p);
      const b = await confirmHeld(q);
      const notDue = await lifecycle.markNoShow(a.id);
      expect(notDue).toEqual({
        outcome: 'NOT_DUE',
        dueAt: new Date(a.slot.endAt.getTime() + 30 * 60_000),
      });

      // Move both slots into the past (unique start minutes, 40 min after their end).
      const minuteNow = Math.floor(Date.now() / 60_000) * 60_000;
      for (const [i, { slot }] of [a, b].entries()) {
        const startAt = new Date(minuteNow - (70 + i) * 60_000);
        await prisma.slot.update({
          where: { id: slot.id },
          data: { startAt, endAt: new Date(startAt.getTime() + 30 * 60_000) },
        });
      }
      await prisma.appointment.update({ where: { id: b.id }, data: { status: 'CHECKED_IN' } });

      const patientSocket = connect('/notifications', { token: p.token });
      await nextEvent(patientSocket, 'connect');
      const updated = nextEvent<unknown>(patientSocket, 'appointment:updated');
      expect(await lifecycle.markNoShow(a.id)).toEqual({ outcome: 'NO_SHOW' });
      expect(await updated).toEqual({ appointmentId: a.id, status: 'NO_SHOW' });
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
        'NO_SHOW',
      );
      expect(await lifecycle.markNoShow(a.id)).toEqual({ outcome: 'NOOP' });
      expect(await lifecycle.markNoShow(b.id)).toEqual({ outcome: 'NOOP' });
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: b.id } })).status).toBe(
        'CHECKED_IN',
      );
    });
  });

  describe('confirmInTx (layer 3)', () => {
    const confirm = (id: string) => prisma.$transaction((tx) => lifecycle.confirmInTx(tx, id));

    it('two concurrent confirmations: one CONFIRMED, one ALREADY_CONFIRMED, slot BOOKED once', async () => {
      const p = patients[60]!;
      const slot = await newSlot();
      const id = (await hold(p, slot.id).expect(201)).body.data.appointmentId as string;
      const doctorSocket = connect('/notifications', { token: doctor.token });
      await nextEvent(doctorSocket, 'connect');
      const newForDoctor = nextEvent<unknown>(doctorSocket, 'appointment:new');
      const watcher = await subscribeBooking();
      const booked = nextEvent<unknown>(watcher, 'slot:booked');

      const outcomes = await Promise.all([confirm(id), confirm(id)]);
      expect(outcomes.sort()).toEqual(['ALREADY_CONFIRMED', 'CONFIRMED']);
      const row = await prisma.slot.findUniqueOrThrow({ where: { id: slot.id } });
      expect(row.status).toBe('BOOKED');
      expect(row.version).toBe(1);
      const appt = await prisma.appointment.findUniqueOrThrow({ where: { id } });
      expect(appt.status).toBe('CONFIRMED');
      expect(appt.holdExpiresAt).toBeNull();

      await lifecycle.afterConfirmed(id);
      expect(await booked).toEqual({ slotId: slot.id });
      expect(await newForDoctor).toEqual({
        appointmentId: id,
        startAt: slot.startAt.toISOString(),
      });
      expect(await redis.get(slotHoldKey(slot.id))).toBeNull();
      expect(await queue.getJob(expireHoldJobId(id))).toBeUndefined();
      // mark-no-show is scheduled at endAt + 30 min, once (afterConfirmed is safe to call twice).
      await lifecycle.afterConfirmed(id);
      const noShow = await queue.getJob(noShowJobId(id));
      expect(noShow?.name).toBe('mark-no-show');
      expect(noShow?.id).toBe(`noshow-${id}`);
      const dueAt = slot.endAt.getTime() + 30 * 60_000;
      expect(Math.abs(noShow!.timestamp + (noShow!.opts.delay ?? 0) - dueAt)).toBeLessThan(10_000);
      // A booked slot cannot be held or released any more.
      expect((await hold(patients[61]!, slot.id)).body.error.code).toBe('SLOT_NOT_AVAILABLE');
      expect((await release(p, id)).body.error.code).toBe('APPOINTMENT_NOT_CANCELLABLE');
    });

    it('late payment of an EXPIRED hold: CONFIRMED if the slot is free, CONFLICT if re-held', async () => {
      const [a, b, c] = [patients[62]!, patients[63]!, patients[64]!];
      const free = await newSlot();
      const late = (await hold(a, free.id).expect(201)).body.data.appointmentId as string;
      await prisma.appointment.update({ where: { id: late }, data: { status: 'EXPIRED' } });
      expect(await confirm(late)).toBe('CONFIRMED');

      const taken = await newSlot();
      const expired = (await hold(b, taken.id).expect(201)).body.data.appointmentId as string;
      await prisma.appointment.update({ where: { id: expired }, data: { status: 'EXPIRED' } });
      await redis.del(slotHoldKey(taken.id));
      const winner = (await hold(c, taken.id).expect(201)).body.data.appointmentId as string;

      // The caller's transaction must stay usable after CONFLICT (it records REFUND_PENDING).
      const [outcome, afterwards] = await prisma.$transaction(async (tx) => {
        const o = await lifecycle.confirmInTx(tx, expired);
        const n = await tx.appointment.count({ where: { slotId: taken.id } });
        return [o, n] as const;
      });
      expect(outcome).toBe('CONFLICT');
      expect(afterwards).toBe(2);
      expect((await prisma.slot.findUniqueOrThrow({ where: { id: taken.id } })).status).toBe(
        'AVAILABLE',
      );
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: winner } })).status).toBe(
        'PENDING_PAYMENT',
      );
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: expired } })).status).toBe(
        'EXPIRED',
      );
    });
  });

  describe('GET /appointments/me and /appointments/:id', () => {
    it('lists only my appointments with scope ordering, and guards the detail', async () => {
      const [p, stranger] = [patients[70]!, patients[71]!];
      const tomorrow = await newSlot({ startAt: local('20:00', addDays(D, 1)) });
      const later = await newSlot({ startAt: local('20:00', addDays(D, 3)) });
      const past = await newSlot({ startAt: local('20:00', addDays(D, -5)) });
      const make = (slotId: string, status: 'CONFIRMED' | 'COMPLETED', n: number) =>
        prisma.appointment.create({
          data: {
            code: `E2E${Date.now()}${n}`,
            patientId: p.patientId,
            doctorId: doctor.doctorId,
            slotId,
            status,
            priceAtBooking: FEE,
          },
        });
      const a1 = await make(later.id, 'CONFIRMED', 1);
      const a2 = await make(tomorrow.id, 'CONFIRMED', 2);
      const a3 = await make(past.id, 'COMPLETED', 3);

      const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
      const upcoming = await http()
        .get('/api/v1/appointments/me')
        .query({ scope: 'upcoming' })
        .set(auth(p))
        .expect(200);
      expect(upcoming.body.data.map((a: { id: string }) => a.id)).toEqual([a2.id, a1.id]);
      expect(upcoming.body.meta).toEqual({ page: 1, pageSize: 20, total: 2 });
      expect(upcoming.body.data[0]).toMatchObject({
        status: 'CONFIRMED',
        startAt: tomorrow.startAt.toISOString(),
        priceAtBooking: FEE,
        doctor: { id: doctor.doctorId, fullName: 'BS Kiểm Thử Booking', title: 'BS' },
      });

      const pastRes = await http()
        .get('/api/v1/appointments/me')
        .query({ scope: 'past', status: 'COMPLETED' })
        .set(auth(p))
        .expect(200);
      expect(pastRes.body.data.map((a: { id: string }) => a.id)).toEqual([a3.id]);
      const all = await http()
        .get('/api/v1/appointments/me')
        .query({ pageSize: 2 })
        .set(auth(p))
        .expect(200);
      expect(all.body.data.map((a: { id: string }) => a.id)).toEqual([a1.id, a2.id]);
      expect(all.body.meta.total).toBe(3);

      const none = await http().get('/api/v1/appointments/me').set(auth(stranger)).expect(200);
      expect(none.body.data).toEqual([]);
      expect((await http().get('/api/v1/appointments/me').set(auth(doctor))).status).toBe(403);

      await http().get(`/api/v1/appointments/${a1.id}`).set(auth(p)).expect(200);
      const asDoctor = await http()
        .get(`/api/v1/appointments/${a1.id}`)
        .set(auth(doctor))
        .expect(200);
      expect(asDoctor.body.data.code).toBe(a1.code);
      const hidden = await http().get(`/api/v1/appointments/${a1.id}`).set(auth(stranger));
      expect([hidden.status, hidden.body.error.code]).toEqual([404, 'NOT_FOUND']);

      const admin = await prisma.user.findUniqueOrThrow({
        where: { email: SEED_ACCOUNTS.ADMIN },
        select: { id: true, role: true, tokenVersion: true },
      });
      await http()
        .get(`/api/v1/appointments/${a1.id}`)
        .set('Authorization', `Bearer ${tokens.signAccessToken(admin)}`)
        .expect(200);
    });
  });

  describe('Socket.IO', () => {
    it('validates booking:subscribe and caps rooms per socket', async () => {
      const socket = connect('/booking');
      await nextEvent(socket, 'connect');
      expect(
        await socket.emitWithAck('booking:subscribe', { doctorId: 'x', date: '2026-02-30' }),
      ).toEqual({
        ok: false,
        error: 'VALIDATION_FAILED',
      });
      for (let i = 0; i < 7; i++) {
        expect(
          await socket.emitWithAck('booking:subscribe', { doctorId: 'x', date: addDays(D, i) }),
        ).toEqual({ ok: true });
      }
      expect(
        await socket.emitWithAck('booking:subscribe', { doctorId: 'x', date: addDays(D, 7) }),
      ).toEqual({ ok: false, error: 'TOO_MANY_REQUESTS' });
    });

    it('rejects /notifications handshakes without a valid token', async () => {
      for (const auth of [undefined, { token: 'not-a-jwt' }]) {
        const socket = connect('/notifications', auth);
        const err = await nextEvent<Error>(socket, 'connect_error');
        expect(err.message).toBe('UNAUTHORIZED');
      }
    });

    it('limits new connections per client IP and namespace (X-Forwarded-For per TRUST_PROXY)', async () => {
      // The test client connects from 127.0.0.1, a trusted proxy under TRUST_PROXY=loopback, so
      // X-Forwarded-For picks the client IP exactly as for req.ip. A fresh documentation-range
      // address keeps this budget apart from every other socket of the suite.
      const express = app.getHttpAdapter().getInstance() as { get(setting: string): unknown };
      const trust = express.get('trust proxy fn') as (addr: string, hop: number) => boolean;
      expect(trust('127.0.0.1', 0)).toBe(true);
      const docIp = () =>
        `2001:db8::${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;
      const ip = docIp();
      const otherIp = docIp();
      const headers = { 'x-forwarded-for': ip };
      const { connectionsPerIpPerMinute: limit } = app.get<SocketRateLimits>(SOCKET_RATE_LIMITS);
      try {
        for (let i = 0; i < limit; i++) {
          const socket = connect('/booking', undefined, headers);
          await nextEvent(socket, 'connect');
          socket.disconnect();
        }
        const rejected = connect('/booking', undefined, headers);
        const err = await nextEvent<Error & { data?: unknown }>(rejected, 'connect_error');
        expect(err.message).toBe('TOO_MANY_REQUESTS');
        expect(err.data).toEqual({
          code: 'TOO_MANY_REQUESTS',
          retryAfterSeconds: expect.any(Number),
        });
        // Other addresses and the other namespace keep their own budgets.
        await nextEvent(connect('/booking', undefined, { 'x-forwarded-for': otherIp }), 'connect');
        const notifications = connect('/notifications', undefined, headers);
        expect((await nextEvent<Error>(notifications, 'connect_error')).message).toBe(
          'UNAUTHORIZED',
        );
      } finally {
        await redis.del(
          `${RATE_LIMIT_PREFIX}ws-conn:booking:ip:${ip}`,
          `${RATE_LIMIT_PREFIX}ws-conn:booking:ip:${otherIp}`,
          `${RATE_LIMIT_PREFIX}ws-conn:notifications:ip:${ip}`,
        );
      }
    });

    it('slot events reach only the room of that doctor and day', async () => {
      const otherDay = await subscribeBooking(addDays(D, 1));
      const sameDay = await subscribeBooking();
      let leaked = false;
      otherDay.on('slot:held', () => (leaked = true));
      const slot = await newSlot();
      const held = nextEvent<unknown>(sameDay, 'slot:held');
      await hold(patients[80]!, slot.id).expect(201);
      await held;
      await new Promise((r) => setTimeout(r, 200));
      expect(leaked).toBe(false);
    });
  });
});
