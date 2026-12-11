/**
 * Phase 6 appointment actions against the dev Postgres + Redis (SYSTEM_DESIGN 2.4, 6.6, 6.7,
 * 12.2): patient cancellation with the refund policy, admin list + cancel with audit log, the
 * doctor's day list and visit transitions, and day-off cancellation after regeneration.
 * Only users created here (email prefix `apptact-`) and their rows/jobs are removed in afterAll.
 */
import './slots/worker-off';
import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@medibook/shared';
import { type Queue } from 'bullmq';
import { fromZonedTime } from 'date-fns-tz';
import { type AddressInfo } from 'node:net';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import type Redis from 'ioredis';
import { AppModule } from '../src/app.module';
import { RATE_LIMIT_PREFIX } from '../src/common/rate-limit/rate-limiter.service';
import { REDIS } from '../src/infra/redis/redis.module';
import { setupApp } from '../src/app.setup';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { jobId, noShowJobId, QueueName, refundJobId } from '../src/infra/queue/queue.constants';
import { TokenService } from '../src/modules/auth/token.service';
import {
  AppointmentCancellationService,
  DAY_OFF_CANCEL_REASON,
} from '../src/modules/appointments/appointment-cancellation.service';
import { generateAppointmentCode } from '../src/modules/booking/booking-ids';
import { addDays, clinicDateOf, dayOfWeek } from '../src/modules/slots/slot-computation';
import {
  EventRepairService,
  repairCounterKey,
} from '../src/modules/notifications/event-repair.service';
import { NotificationEventsProducer } from '../src/modules/notifications/notification-events';
import { SlotGenerationService } from '../src/modules/slots/slot-generation.service';
import { TEST_EMAIL_DOMAIN, uniqueEmail } from './utils/auth-app';

const TZ = 'Asia/Ho_Chi_Minh';
const FEE = 300_000;
const MIN = 60_000;
const PREFIX = 'apptact-';
/** Three days ahead: well beyond the 24h full-refund window, inside the 30-day horizon. */
const D = addDays(clinicDateOf(new Date(), TZ), 3);
const local = (hhmm: string, date = D): Date => fromZonedTime(`${date}T${hhmm}:00`, TZ);

interface TestUser {
  userId: string;
  token: string;
}
interface TestPatient extends TestUser {
  patientId: string;
}
interface TestDoctor extends TestUser {
  doctorId: string;
}

describe('Appointment actions (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tokens: TokenService;
  let bookingQueue: Queue;
  let paymentQueue: Queue;
  let notificationQueue: Queue;
  let cancellation: AppointmentCancellationService;
  let generation: SlotGenerationService;
  let baseUrl: string;
  let doctor: TestDoctor;
  let otherDoctor: TestDoctor;
  let patient: TestPatient;
  let otherPatient: TestPatient;
  let admin: TestUser;
  const sockets: ClientSocket[] = [];

  const http = () => request(app.getHttpServer());
  const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

  async function createUser(role: Role, label: string): Promise<TestPatient> {
    const user = await prisma.user.create({
      data: {
        email: uniqueEmail(`${PREFIX}${label}`),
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

  /** Doctor working 08:00-12:00 (30' slots) on day D's weekday. */
  async function createDoctor(label: string): Promise<TestDoctor> {
    const specialty = await prisma.specialty.findFirstOrThrow({ select: { id: true } });
    const user = await prisma.user.create({
      data: {
        email: uniqueEmail(`${PREFIX}${label}`),
        fullName: 'BS Kiểm Thử Huỷ Lịch',
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: {
          create: {
            specialtyId: specialty.id,
            title: 'BS',
            consultationFee: FEE,
            schedules: {
              create: [{ dayOfWeek: dayOfWeek(D), startTime: '08:00', endTime: '12:00' }],
            },
          },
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

  /** A paid, CONFIRMED appointment: BOOKED slot + SUCCEEDED payment (as after a VNPay IPN). */
  async function confirmed(opts: {
    startAt: Date;
    minutes?: number;
    patient?: TestPatient;
    doctor?: TestDoctor;
    status?: 'CONFIRMED' | 'PENDING_PAYMENT' | 'CHECKED_IN';
  }) {
    const doc = opts.doctor ?? doctor;
    const pat = opts.patient ?? patient;
    const status = opts.status ?? 'CONFIRMED';
    const slot = await prisma.slot.create({
      data: {
        doctorId: doc.doctorId,
        startAt: opts.startAt,
        endAt: new Date(opts.startAt.getTime() + (opts.minutes ?? 30) * MIN),
        status: status === 'PENDING_PAYMENT' ? 'AVAILABLE' : 'BOOKED',
      },
      select: { id: true, doctorId: true, startAt: true, endAt: true },
    });
    const appt = await prisma.appointment.create({
      data: {
        code: generateAppointmentCode(),
        patientId: pat.patientId,
        doctorId: doc.doctorId,
        slotId: slot.id,
        status,
        priceAtBooking: FEE,
        confirmedAt: status === 'PENDING_PAYMENT' ? null : new Date(),
        holdExpiresAt: status === 'PENDING_PAYMENT' ? new Date(Date.now() + 10 * MIN) : null,
      },
      select: { id: true, code: true },
    });
    const payment = await prisma.payment.create({
      data: {
        appointmentId: appt.id,
        provider: 'VNPAY',
        status: status === 'PENDING_PAYMENT' ? 'PENDING' : 'SUCCEEDED',
        amount: FEE,
        txnRef: `E2E${Date.now()}${Math.random().toString(36).slice(2, 8)}`,
        expiresAt: new Date(Date.now() + 15 * MIN),
        paidAt: status === 'PENDING_PAYMENT' ? null : new Date(),
      },
      select: { id: true },
    });
    return { id: appt.id, code: appt.code, slot, paymentId: payment.id };
  }

  const cancelAsPatient = (u: TestUser, id: string, reason = 'Bận việc gia đình') =>
    http().post(`/api/v1/appointments/${id}/cancel`).set(auth(u)).send({ reason });

  function connect(nsp: string, authData?: Record<string, unknown>): ClientSocket {
    const socket = io(`${baseUrl}${nsp}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: authData,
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

  // Per-user route limits (cancel 5/min, review 5/min) would trip this suite's repeated calls.
  beforeEach(async () => {
    const redis = app.get<Redis>(REDIS);
    for (const pattern of [`${RATE_LIMIT_PREFIX}cancel:*`, `${RATE_LIMIT_PREFIX}review:*`]) {
      const keys = await redis.keys(pattern);
      if (keys.length > 0) await redis.del(...keys);
    }
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    prisma = app.get(PrismaService);
    tokens = app.get(TokenService);
    bookingQueue = app.get<Queue>(getQueueToken(QueueName.BOOKING));
    paymentQueue = app.get<Queue>(getQueueToken(QueueName.PAYMENT));
    notificationQueue = app.get<Queue>(getQueueToken(QueueName.NOTIFICATION));
    cancellation = app.get(AppointmentCancellationService);
    generation = app.get(SlotGenerationService);

    await cleanup();
    doctor = await createDoctor('doctor');
    otherDoctor = await createDoctor('doctor2');
    patient = await createUser(Role.PATIENT, 'patient');
    otherPatient = await createUser(Role.PATIENT, 'patient2');
    admin = await createUser(Role.ADMIN, 'admin');
  });

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    if (prisma) await cleanup();
    if (app) await app.close();
  });

  /** Rows and jobs of the users created by this file only. */
  async function cleanup(): Promise<void> {
    const mine = { email: { startsWith: PREFIX, endsWith: `@${TEST_EMAIL_DOMAIN}` } };
    const appts = await prisma.appointment.findMany({
      where: { OR: [{ patient: { user: mine } }, { doctor: { user: mine } }] },
      select: { id: true, payments: { select: { id: true } } },
    });
    const ids = appts.map((a) => a.id);
    const paymentIds = appts.flatMap((a) => a.payments.map((p) => p.id));
    await Promise.all([
      ...ids.map((id) => bookingQueue.remove(noShowJobId(id)).catch(() => 0)),
      ...ids.map((id) =>
        notificationQueue.remove(jobId('event', 'appointment-cancelled', id)).catch(() => 0),
      ),
      ...paymentIds.map((id) => paymentQueue.remove(refundJobId(id)).catch(() => 0)),
    ]);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.payment.deleteMany({ where: { appointmentId: { in: ids } } });
    await prisma.appointment.deleteMany({ where: { id: { in: ids } } });
    await prisma.user.deleteMany({ where: mine });
  }

  describe('POST /appointments/:id/cancel (patient)', () => {
    it('>= 24h ahead: 100% refund requested atomically, slot freed, events published', async () => {
      const a = await confirmed({ startAt: local('08:00') });

      // Preview on the detail endpoint.
      const before = await http().get(`/api/v1/appointments/${a.id}`).set(auth(patient));
      expect(before.status).toBe(200);
      expect(before.body.data).toMatchObject({
        status: 'CONFIRMED',
        cancellation: { allowed: true, refundAmount: FEE },
        canReview: false,
      });

      const watcher = connect('/booking');
      await nextEvent(watcher, 'connect');
      expect(
        await watcher.timeout(3000).emitWithAck('booking:subscribe', {
          doctorId: doctor.doctorId,
          date: D,
        }),
      ).toEqual({ ok: true });
      const released = nextEvent<Record<string, unknown>>(watcher, 'slot:released');
      const patientSocket = connect('/notifications', { token: patient.token });
      await nextEvent(patientSocket, 'connect');
      const updated = nextEvent<Record<string, unknown>>(patientSocket, 'appointment:updated');

      const res = await cancelAsPatient(patient, a.id);
      expect(res.status).toBe(200);
      expect(res.body.data.refundAmount).toBe(FEE);
      expect(res.body.data.appointment).toMatchObject({
        id: a.id,
        status: 'CANCELLED',
        cancelReason: 'Bận việc gia đình',
        cancellation: null,
      });

      const row = await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } });
      expect(row.cancelledById).toBe(patient.userId);
      expect(row.cancelledAt).not.toBeNull();
      const payment = await prisma.payment.findUniqueOrThrow({ where: { id: a.paymentId } });
      expect(payment.status).toBe('REFUND_PENDING');
      expect(payment.failureReason).toBe('CANCELLED_BY_PATIENT');
      const refundJob = await paymentQueue.getJob(refundJobId(a.paymentId));
      expect(refundJob?.data).toMatchObject({ paymentId: a.paymentId, amount: FEE });
      // In the doctor's 08:00-12:00 schedule and free of overlaps: bookable again.
      expect((await prisma.slot.findUniqueOrThrow({ where: { id: a.slot.id } })).status).toBe(
        'AVAILABLE',
      );

      expect(
        await notificationQueue.getJob(jobId('event', 'appointment-cancelled', a.id)),
      ).toBeDefined();
      // The cancellation message announces the refund; no separate refund-requested event.
      expect(
        await notificationQueue.getJob(jobId('event', 'refund-requested', a.paymentId)),
      ).toBeUndefined();
      expect(await released).toEqual({ slotId: a.slot.id });
      expect(await updated).toEqual({ appointmentId: a.id, status: 'CANCELLED' });
    });

    it('< 24h ahead: cancelled without refund; a slot outside the schedule is blocked', async () => {
      const startAt = new Date(Math.ceil((Date.now() + 3 * 60 * MIN) / MIN) * MIN);
      const a = await confirmed({ startAt });
      const before = await http().get(`/api/v1/appointments/${a.id}`).set(auth(patient));
      expect(before.body.data.cancellation).toEqual({ allowed: true, refundAmount: 0 });

      const res = await cancelAsPatient(patient, a.id);
      expect(res.status).toBe(200);
      expect(res.body.data.refundAmount).toBe(0);
      const payment = await prisma.payment.findUniqueOrThrow({ where: { id: a.paymentId } });
      expect(payment.status).toBe('SUCCEEDED');
      // Kept by policy, so the admin "needs attention" list leaves it out.
      expect(payment.failureReason).toBe('CANCELLED_LATE_NO_REFUND');
      expect(await paymentQueue.getJob(refundJobId(a.paymentId))).toBeUndefined();
      expect((await prisma.slot.findUniqueOrThrow({ where: { id: a.slot.id } })).status).toBe(
        'BLOCKED',
      );
    });

    it('refuses (409) when the refund shown in the dialog no longer applies', async () => {
      const startAt = new Date(Math.ceil((Date.now() + 5 * 60 * MIN) / MIN) * MIN);
      const a = await confirmed({ startAt });
      const res = await http()
        .post(`/api/v1/appointments/${a.id}/cancel`)
        .set(auth(patient))
        .send({ reason: 'Bận việc', expectedRefundAmount: 300_000 });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CANCELLATION_REFUND_CHANGED');
      expect(res.body.error.details).toEqual({ refundAmount: 0 });
      const after = await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } });
      expect(after.status).toBe('CONFIRMED');
      const ok = await http()
        .post(`/api/v1/appointments/${a.id}/cancel`)
        .set(auth(patient))
        .send({ reason: 'Bận việc', expectedRefundAmount: 0 });
      expect(ok.status).toBe(200);
    });

    it("someone else's appointment is a 404; a doctor or admin token is refused (403)", async () => {
      const a = await confirmed({ startAt: local('08:30') });
      expect((await cancelAsPatient(otherPatient, a.id)).status).toBe(404);
      expect((await cancelAsPatient(patient, 'does-not-exist')).status).toBe(404);
      expect((await cancelAsPatient(doctor, a.id)).status).toBe(403);
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
        'CONFIRMED',
      );
    });

    it('double cancel: second is 409; concurrent cancels refund exactly once', async () => {
      const a = await confirmed({ startAt: local('09:00') });
      expect((await cancelAsPatient(patient, a.id)).status).toBe(200);
      const again = await cancelAsPatient(patient, a.id);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('APPOINTMENT_NOT_CANCELLABLE');

      const b = await confirmed({ startAt: local('09:30') });
      const results = await Promise.all(
        Array.from({ length: 5 }, () => cancelAsPatient(patient, b.id)),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
      const payment = await prisma.payment.findUniqueOrThrow({ where: { id: b.paymentId } });
      expect(payment.status).toBe('REFUND_PENDING');
    });

    it('unpaid holds and visits in progress are not cancellable here', async () => {
      const hold = await confirmed({ startAt: local('10:00'), status: 'PENDING_PAYMENT' });
      const res = await cancelAsPatient(patient, hold.id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('APPOINTMENT_NOT_CANCELLABLE');

      const checkedIn = await confirmed({ startAt: local('10:30'), status: 'CHECKED_IN' });
      expect((await cancelAsPatient(patient, checkedIn.id)).status).toBe(409);
    });

    it('rejects a missing or too short reason (400)', async () => {
      const a = await confirmed({ startAt: local('11:00') });
      const res = await http()
        .post(`/api/v1/appointments/${a.id}/cancel`)
        .set(auth(patient))
        .send({ reason: 'x' });
      expect(res.status).toBe(400);
    });
  });

  describe('/admin/appointments', () => {
    it('lists with filters (code, patient email, status, date range), newest first', async () => {
      const a = await confirmed({ startAt: local('08:00', addDays(D, 1)) });
      const byCode = await http()
        .get('/api/v1/admin/appointments')
        .query({ q: a.code.toLowerCase() })
        .set(auth(admin));
      expect(byCode.status).toBe(200);
      expect(byCode.body.meta.total).toBe(1);
      expect(byCode.body.data[0]).toMatchObject({
        id: a.id,
        status: 'CONFIRMED',
        doctor: { id: doctor.doctorId },
        patient: { id: patient.patientId, fullName: 'E2E patient' },
      });
      expect(byCode.body.data[0]).not.toHaveProperty('cancellation');

      const email = (await prisma.user.findUniqueOrThrow({ where: { id: patient.userId } })).email;
      const byEmail = await http()
        .get('/api/v1/admin/appointments')
        .query({
          q: email,
          doctorId: doctor.doctorId,
          status: 'CONFIRMED',
          from: addDays(D, 1),
          to: addDays(D, 1),
        })
        .set(auth(admin));
      expect(byEmail.body.data.map((x: { id: string }) => x.id)).toEqual([a.id]);

      const outside = await http()
        .get('/api/v1/admin/appointments')
        .query({ q: a.code, to: D })
        .set(auth(admin));
      expect(outside.body.meta.total).toBe(0);

      const list = await http()
        .get('/api/v1/admin/appointments')
        .query({ doctorId: doctor.doctorId, pageSize: 100 })
        .set(auth(admin));
      const created = (list.body.data as { createdAt: string }[]).map((x) => x.createdAt);
      expect(created).toEqual([...created].sort().reverse());

      expect((await http().get('/api/v1/admin/appointments').set(auth(patient))).status).toBe(403);
    });

    it('cancel: 100% refund even inside 24h, audit log in the same transaction', async () => {
      const startAt = new Date(Math.ceil((Date.now() + 2 * 60 * MIN) / MIN) * MIN);
      const a = await confirmed({ startAt });
      const res = await http()
        .post(`/api/v1/admin/appointments/${a.id}/cancel`)
        .set(auth(admin))
        .send({ reason: 'Phòng khám mất điện' });
      expect(res.status).toBe(200);
      expect(res.body.data.refundAmount).toBe(FEE);
      expect(res.body.data.appointment).toMatchObject({ status: 'CANCELLED', cancellation: null });

      const payment = await prisma.payment.findUniqueOrThrow({ where: { id: a.paymentId } });
      expect(payment).toMatchObject({
        status: 'REFUND_PENDING',
        failureReason: 'CANCELLED_BY_ADMIN',
      });
      expect(await paymentQueue.getJob(refundJobId(a.paymentId))).toBeDefined();
      const logs = await prisma.auditLog.findMany({ where: { entityId: a.id } });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        actorId: admin.userId,
        action: 'appointment.cancel',
        entity: 'Appointment',
        metadata: { reason: 'Phòng khám mất điện', refundAmount: FEE },
      });

      const again = await http()
        .post(`/api/v1/admin/appointments/${a.id}/cancel`)
        .set(auth(admin))
        .send({ reason: 'Phòng khám mất điện' });
      expect(again.status).toBe(409);
      expect(await prisma.auditLog.count({ where: { entityId: a.id } })).toBe(1);
      expect(
        (
          await http()
            .post('/api/v1/admin/appointments/nope/cancel')
            .set(auth(admin))
            .send({ reason: 'abc' })
        ).status,
      ).toBe(404);
    });

    it('cancel after the start: refunded, slot kept BOOKED as history', async () => {
      const a = await confirmed({ startAt: new Date(Date.now() - 10 * MIN) });
      const res = await http()
        .post(`/api/v1/admin/appointments/${a.id}/cancel`)
        .set(auth(admin))
        .send({ reason: 'Bác sĩ vắng đột xuất' });
      expect(res.status).toBe(200);
      expect(res.body.data.refundAmount).toBe(FEE);
      expect((await prisma.slot.findUniqueOrThrow({ where: { id: a.slot.id } })).status).toBe(
        'BOOKED',
      );
    });
  });

  describe('/doctor/appointments', () => {
    const patch = (u: TestUser, id: string, action: string, body: object = {}) =>
      http().patch(`/api/v1/doctor/appointments/${id}/${action}`).set(auth(u)).send(body);

    it('lists one clinic day by start time, only appointments that were confirmed', async () => {
      const day = addDays(D, 2);
      const late = await confirmed({ startAt: local('10:00', day) });
      const early = await confirmed({ startAt: local('08:00', day), patient: otherPatient });
      await confirmed({ startAt: local('09:00', day), status: 'PENDING_PAYMENT' });
      const res = await http()
        .get('/api/v1/doctor/appointments')
        .query({ date: day })
        .set(auth(doctor));
      expect(res.status).toBe(200);
      expect(res.body.data.map((x: { id: string }) => x.id)).toEqual([early.id, late.id]);
      expect(res.body.data[0].patient).toMatchObject({ id: otherPatient.patientId });

      const filtered = await http()
        .get('/api/v1/doctor/appointments')
        .query({ date: day, status: 'CANCELLED' })
        .set(auth(doctor));
      expect(filtered.body.meta.total).toBe(0);

      const other = await http()
        .get('/api/v1/doctor/appointments')
        .query({ date: day })
        .set(auth(otherDoctor));
      expect(other.body.meta.total).toBe(0);

      const today = await http().get('/api/v1/doctor/appointments').set(auth(doctor));
      expect(today.status).toBe(200);
      const todayClinic = clinicDateOf(new Date(), TZ);
      for (const x of today.body.data as { startAt: string }[]) {
        expect(clinicDateOf(new Date(x.startAt), TZ)).toBe(todayClinic);
      }
    });

    it('check-in -> complete with notes; wrong state 409; patient can then review', async () => {
      const a = await confirmed({ startAt: new Date(Date.now() + 30 * MIN) });
      await bookingQueue.add(
        'mark-no-show',
        { appointmentId: a.id },
        {
          jobId: noShowJobId(a.id),
          delay: 3_600_000,
        },
      );
      const patientSocket = connect('/notifications', { token: patient.token });
      await nextEvent(patientSocket, 'connect');
      const updated = nextEvent<Record<string, unknown>>(patientSocket, 'appointment:updated');

      expect((await patch(otherDoctor, a.id, 'check-in')).status).toBe(404);
      const early = await patch(doctor, a.id, 'complete');
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('APPOINTMENT_INVALID_TRANSITION');

      const checkIn = await patch(doctor, a.id, 'check-in');
      expect(checkIn.status).toBe(200);
      expect(checkIn.body.data).toMatchObject({ id: a.id, status: 'CHECKED_IN' });
      expect(checkIn.body.data.checkedInAt).not.toBeNull();
      expect(await updated).toEqual({ appointmentId: a.id, status: 'CHECKED_IN' });
      expect(await bookingQueue.getJob(noShowJobId(a.id))).toBeUndefined();

      const twice = await patch(doctor, a.id, 'check-in');
      expect(twice.status).toBe(409);
      expect(twice.body.error.code).toBe('APPOINTMENT_INVALID_TRANSITION');
      expect((await patch(doctor, a.id, 'no-show')).status).toBe(409);

      const done = await patch(doctor, a.id, 'complete', { notes: '  Tái khám sau 2 tuần  ' });
      expect(done.status).toBe(200);
      expect(done.body.data).toMatchObject({
        status: 'COMPLETED',
        doctorNotes: 'Tái khám sau 2 tuần',
      });
      expect(done.body.data.completedAt).not.toBeNull();

      const seen = await http().get(`/api/v1/appointments/${a.id}`).set(auth(patient));
      expect(seen.body.data).toMatchObject({
        status: 'COMPLETED',
        canReview: true,
        cancellation: null,
      });
      expect((await cancelAsPatient(patient, a.id)).status).toBe(409);
    });

    it('check-in only inside its window', async () => {
      const a = await confirmed({ startAt: local('11:30') });
      const res = await patch(doctor, a.id, 'check-in');
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('APPOINTMENT_INVALID_TRANSITION');
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
        'CONFIRMED',
      );
    });

    it('no-show only after the start, and only for the own doctor', async () => {
      const future = await confirmed({ startAt: new Date(Date.now() + 90 * MIN) });
      expect((await patch(doctor, future.id, 'no-show')).status).toBe(409);

      const started = await confirmed({ startAt: new Date(Date.now() - 10 * MIN) });
      expect((await patch(otherDoctor, started.id, 'no-show')).status).toBe(404);
      expect((await patch(patient, started.id, 'no-show')).status).toBe(403);
      const res = await patch(doctor, started.id, 'no-show');
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('NO_SHOW');
      expect((await patch(doctor, started.id, 'check-in')).status).toBe(409);
    });
  });

  describe('day off over CONFIRMED appointments', () => {
    it('regeneration + day-off cancellation: 100% refund, slot blocked, idempotent', async () => {
      const dayOffDoctor = await createDoctor('dayoff');
      const covered = await confirmed({ startAt: local('09:00'), doctor: dayOffDoctor });
      const outside = await confirmed({ startAt: local('10:00'), doctor: dayOffDoctor });
      const otherDay = await confirmed({
        startAt: local('09:00', addDays(D, 7)),
        doctor: dayOffDoctor,
      });
      await prisma.scheduleException.create({
        data: {
          doctorId: dayOffDoctor.doctorId,
          date: new Date(`${D}T00:00:00.000Z`),
          startTime: '08:30',
          endTime: '09:30',
          reason: 'Việc riêng',
        },
      });

      const regen = await generation.regenerateDoctor(dayOffDoctor.doctorId);
      expect(regen.bookedConflicts).toContain(covered.slot.id);
      expect(await cancellation.cancelDayOffConflicts(dayOffDoctor.doctorId)).toBe(1);

      const row = await prisma.appointment.findUniqueOrThrow({ where: { id: covered.id } });
      expect(row).toMatchObject({
        status: 'CANCELLED',
        cancelledById: dayOffDoctor.userId,
        cancelReason: DAY_OFF_CANCEL_REASON,
      });
      expect(
        await prisma.payment.findUniqueOrThrow({ where: { id: covered.paymentId } }),
      ).toMatchObject({ status: 'REFUND_PENDING', failureReason: 'CANCELLED_BY_DOCTOR_DAY_OFF' });
      expect(await paymentQueue.getJob(refundJobId(covered.paymentId))).toBeDefined();
      expect((await prisma.slot.findUniqueOrThrow({ where: { id: covered.slot.id } })).status).toBe(
        'BLOCKED',
      );
      for (const a of [outside, otherDay]) {
        expect((await prisma.appointment.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
          'CONFIRMED',
        );
      }

      // Regeneration running again (or the daily job) changes nothing more.
      await generation.regenerateDoctor(dayOffDoctor.doctorId);
      expect(await cancellation.cancelDayOffConflicts(dayOffDoctor.doctorId)).toBe(0);
      expect((await prisma.slot.findUniqueOrThrow({ where: { id: covered.slot.id } })).status).toBe(
        'BLOCKED',
      );
    });
  });
  describe('schedule changes over CONFIRMED appointments (P2-1)', () => {
    const dow = () => dayOfWeek(D);

    it('removing the morning shift or changing the slot length is a 409 with the visits', async () => {
      const doc = await createDoctor('schedconf');
      const visit = await confirmed({ startAt: local('09:00'), doctor: doc });

      const weekly = await http()
        .put('/api/v1/doctor/schedule/weekly')
        .set(auth(doc))
        .send({ shifts: [{ dayOfWeek: dow(), startTime: '13:00', endTime: '17:00' }] });
      expect(weekly.status).toBe(409);
      expect(weekly.body.error.code).toBe('SCHEDULE_CONFLICTS_APPOINTMENTS');
      expect(weekly.body.error.details.conflicts).toEqual([
        {
          appointmentId: visit.id,
          code: visit.code,
          startAt: local('09:00').toISOString(),
          endAt: local('09:30').toISOString(),
        },
      ]);
      // Nothing was saved.
      expect(
        await prisma.weeklySchedule.findMany({
          where: { doctorId: doc.doctorId },
          select: { startTime: true },
        }),
      ).toEqual([{ startTime: '08:00' }]);

      const duration = await http()
        .patch('/api/v1/doctor/profile')
        .set(auth(doc))
        .send({ slotDurationMin: 45 });
      expect(duration.status).toBe(409);
      expect(duration.body.error.code).toBe('SCHEDULE_CONFLICTS_APPOINTMENTS');

      const byAdmin = await http()
        .patch(`/api/v1/admin/doctors/${doc.doctorId}`)
        .set(auth(admin))
        .send({ slotDurationMin: 60 });
      expect(byAdmin.status).toBe(409);
      expect(
        (await prisma.doctorProfile.findUniqueOrThrow({ where: { id: doc.doctorId } }))
          .slotDurationMin,
      ).toBe(30);
    });

    it('changes that keep every visit, or after the visit is cancelled, are saved', async () => {
      const doc = await createDoctor('schedok');
      const visit = await confirmed({ startAt: local('09:00'), doctor: doc });
      // A visit in progress never blocks: regeneration does not touch started slots.
      await confirmed({
        startAt: new Date(Math.floor((Date.now() - 10 * MIN) / MIN) * MIN),
        doctor: doc,
        status: 'CHECKED_IN',
      });

      // Longer shift, same slots: the 09:00 visit still fits.
      const longer = await http()
        .put('/api/v1/doctor/schedule/weekly')
        .set(auth(doc))
        .send({ shifts: [{ dayOfWeek: dow(), startTime: '08:00', endTime: '12:30' }] });
      expect(longer.status).toBe(200);
      // Fee only: no schedule check.
      const fee = await http()
        .patch('/api/v1/doctor/profile')
        .set(auth(doc))
        .send({ consultationFee: 350_000 });
      expect(fee.status).toBe(200);

      await prisma.appointment.update({
        where: { id: visit.id },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'x' },
      });
      const duration = await http()
        .patch('/api/v1/doctor/profile')
        .set(auth(doc))
        .send({ slotDurationMin: 45 });
      expect(duration.status).toBe(200);
      expect(duration.body.data.slotDurationMin).toBe(45);
    });
  });
  describe('repair of lost appointment events', () => {
    it('re-publishes confirmed and cancelled facts that never produced a notice', async () => {
      const repair = new EventRepairService(
        prisma,
        new NotificationEventsProducer(notificationQueue),
        notificationQueue,
        app.get<Redis>(REDIS),
      );
      const at = (h: number) => new Date(Math.ceil((Date.now() + h * 60 * MIN) / MIN) * MIN);
      const lost = await confirmed({ startAt: at(11) });
      const handled = await confirmed({ startAt: at(13) });
      const fresh = await confirmed({ startAt: at(15) });
      const gone = await confirmed({ startAt: at(17) });
      const past = new Date(Date.now() - 5 * MIN);
      await prisma.appointment.updateMany({
        where: { id: { in: [lost.id, handled.id, gone.id] } },
        data: { confirmedAt: past },
      });
      await prisma.appointment.update({
        where: { id: gone.id },
        data: { status: 'CANCELLED', cancelledAt: past, cancelReason: 'x' },
      });
      await prisma.notification.create({
        data: {
          userId: patient.userId,
          type: 'APPOINTMENT_CONFIRMED',
          title: 't',
          body: 'b',
          dedupeKey: `appt-confirmed:${handled.id}:${patient.userId}`,
        },
      });
      const ids = [lost, handled, fresh, gone].flatMap((a) => [
        jobId('event', 'appointment-confirmed', a.id),
        jobId('event', 'appointment-cancelled', a.id),
      ]);
      await Promise.all(ids.map((id) => notificationQueue.remove(id).catch(() => 0)));
      await app.get<Redis>(REDIS).del(...ids.map(repairCounterKey));

      await repair.repair();

      const has = async (event: string, id: string) =>
        (await notificationQueue.getJob(jobId('event', event, id))) !== undefined;
      expect(await has('appointment-confirmed', lost.id)).toBe(true);
      expect(await has('appointment-confirmed', handled.id)).toBe(false);
      // Confirmed a moment ago: the normal publish still has time to run.
      expect(await has('appointment-confirmed', fresh.id)).toBe(false);
      expect(await has('appointment-cancelled', gone.id)).toBe(true);
      await Promise.all(ids.map((id) => notificationQueue.remove(id).catch(() => 0)));
    });
  });
});
