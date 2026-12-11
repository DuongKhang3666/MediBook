/**
 * Slot generation + public slot reads against the dev Postgres + Redis.
 * A dedicated test doctor (email in TEST_EMAIL_DOMAIN) carries most assertions; "now" is pinned
 * to tomorrow 09:05 clinic time through the Clock provider so statuses are deterministic.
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
import { AppConfigService } from '../src/config/app-config.service';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { QueueName } from '../src/infra/queue/queue.constants';
import { REDIS } from '../src/infra/redis/redis.module';
import { Clock } from '../src/modules/slots/clock';
import { addDays, clinicDateOf, monthBounds } from '../src/modules/slots/slot-computation';
import { SlotGenerationService } from '../src/modules/slots/slot-generation.service';
import { patientHoldValue, slotHoldKey } from '../src/modules/slots/slot-hold';
import {
  GENERATE_SLOTS_CRON,
  GENERATE_SLOTS_SCHEDULER_ID,
  SlotsScheduler,
} from '../src/modules/slots/slots.scheduler';
import { deleteTestUsers, SEED_ACCOUNTS, TEST_EMAIL_DOMAIN, uniqueEmail } from './utils/auth-app';

const TZ = 'Asia/Ho_Chi_Minh';
const OPEN_DAYS = 30;
const MORNING = { startTime: '08:00', endTime: '11:30' };
const AFTERNOON = { startTime: '13:30', endTime: '17:00' };

/** D = tomorrow in clinic time; now = D 09:05 local. */
const D = addDays(clinicDateOf(new Date(), TZ), 1);
const NOW = fromZonedTime(`${D}T09:05:00`, TZ);
const local = (date: string, hhmm: string): Date => fromZonedTime(`${date}T${hhmm}:00`, TZ);

interface SlotRowLite {
  id: string;
  startAt: Date;
  endAt: Date;
  status: string;
}

describe('Slots (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let generation: SlotGenerationService;
  let doctorId: string;
  let patientId: string;
  const holdKeys: string[] = [];
  const seededSlotIdsBefore = new Set<string>();
  let seededDoctorId: string;

  const http = () => request(app.getHttpServer());
  const futureSlots = (): Promise<SlotRowLite[]> =>
    prisma.slot.findMany({
      where: { doctorId, startAt: { gte: NOW } },
      select: { id: true, startAt: true, endAt: true, status: true },
      orderBy: { startAt: 'asc' },
    });
  const slotAt = async (date: string, hhmm: string): Promise<SlotRowLite> =>
    prisma.slot.findUniqueOrThrow({
      where: { doctorId_startAt: { doctorId, startAt: local(date, hhmm) } },
      select: { id: true, startAt: true, endAt: true, status: true },
    });
  const hold = async (slotId: string, userId: string): Promise<void> => {
    const key = slotHoldKey(slotId);
    holdKeys.push(key);
    await redis.set(key, patientHoldValue(`appt${Date.now()}`, userId), 'PX', 600_000);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock)
      .useValue({ now: () => new Date(NOW) })
      .compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    redis = app.get<Redis>(REDIS);
    generation = app.get(SlotGenerationService);

    expect(app.get(AppConfigService).get('CLINIC_TIMEZONE')).toBe(TZ);
    expect(app.get(AppConfigService).get('BOOKING_OPEN_DAYS')).toBe(OPEN_DAYS);

    await deleteTestData(prisma);
    const specialty = await prisma.specialty.findFirstOrThrow({ select: { id: true } });
    const user = await prisma.user.create({
      data: {
        email: uniqueEmail('slots-doctor'),
        fullName: 'BS Kiểm Thử Slot',
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: {
          create: {
            specialtyId: specialty.id,
            title: 'BS',
            consultationFee: 200_000,
            slotDurationMin: 30,
            schedules: {
              create: [0, 1, 2, 3, 4, 5, 6].flatMap((dayOfWeek) => [
                { dayOfWeek, ...MORNING },
                { dayOfWeek, ...AFTERNOON },
              ]),
            },
          },
        },
      },
      select: { doctorProfile: { select: { id: true } } },
    });
    doctorId = user.doctorProfile!.id;
    const patient = await prisma.user.findUniqueOrThrow({
      where: { email: SEED_ACCOUNTS.PATIENT },
      select: { patientProfile: { select: { id: true } } },
    });
    patientId = patient.patientProfile!.id;

    const seeded = await prisma.user.findUniqueOrThrow({
      where: { email: SEED_ACCOUNTS.DOCTOR },
      select: { doctorProfile: { select: { id: true } } },
    });
    seededDoctorId = seeded.doctorProfile!.id;
    const before = await prisma.slot.findMany({
      where: { doctorId: seededDoctorId },
      select: { id: true },
    });
    before.forEach((s) => seededSlotIdsBefore.add(s.id));
  });

  afterAll(async () => {
    if (holdKeys.length > 0) await redis.del(...holdKeys);
    await deleteTestData(prisma);
    if (seededDoctorId) {
      await prisma.slot.deleteMany({
        where: {
          doctorId: seededDoctorId,
          id: { notIn: [...seededSlotIdsBefore] },
          appointments: { none: {} },
        },
      });
    }
    await app.close();
  });

  describe('generation', () => {
    it('creates today..today+OPEN_DAYS from the weekly schedule and is idempotent', async () => {
      const first = await generation.generateForDoctor(doctorId);
      // 31 days x 14 slots, minus 08:00, 08:30, 09:00 on D (already started at 09:05).
      expect(first.created).toBe(31 * 14 - 3);
      const second = await generation.generateForDoctor(doctorId);
      expect(second.created).toBe(0);
      expect(await prisma.slot.count({ where: { doctorId } })).toBe(31 * 14 - 3);

      const firstSlot = (await futureSlots())[0]!;
      expect(firstSlot.startAt.toISOString()).toBe(local(D, '09:30').toISOString());
      // 09:30 in Vietnam is 02:30Z.
      expect(firstSlot.startAt.toISOString().slice(11, 16)).toBe('02:30');
      const last = await prisma.slot.findFirstOrThrow({
        where: { doctorId },
        orderBy: { startAt: 'desc' },
      });
      expect(last.startAt.toISOString()).toBe(local(addDays(D, OPEN_DAYS), '16:30').toISOString());
    });

    it('is idempotent for a seeded doctor too', async () => {
      await generation.generateForDoctor(seededDoctorId);
      const count = await prisma.slot.count({ where: { doctorId: seededDoctorId } });
      const again = await generation.generateForDoctor(seededDoctorId);
      expect(again.created).toBe(0);
      expect(await prisma.slot.count({ where: { doctorId: seededDoctorId } })).toBe(count);
      expect(count).toBeGreaterThan(0);
    });
  });

  describe('GET /doctors/:id/slots and /availability', () => {
    beforeAll(async () => {
      await hold((await slotAt(D, '10:30')).id, 'someone-else');
      await prisma.slot.update({
        where: { id: (await slotAt(D, '11:00')).id },
        data: { status: 'BLOCKED' },
      });
      await prisma.slot.update({
        where: { id: (await slotAt(D, '13:30')).id },
        data: { status: 'BOOKED' },
      });
    });

    it('merges DB status, Redis holds, lead time and the horizon', async () => {
      const res = await http().get(`/api/v1/doctors/${doctorId}/slots`).query({ date: D });
      expect(res.status).toBe(200);
      const body = res.body.data as {
        date: string;
        timezone: string;
        serverNow: string;
        slots: { startAt: string; status: string; heldByMe: boolean }[];
      };
      expect(body.date).toBe(D);
      expect(body.timezone).toBe(TZ);
      expect(body.serverNow).toBe(NOW.toISOString());
      const byTime = new Map(body.slots.map((s) => [s.startAt, s]));
      const statusAt = (hhmm: string) => byTime.get(local(D, hhmm).toISOString())?.status;

      expect(body.slots).toHaveLength(11);
      expect(body.slots.map((s) => s.startAt)).toEqual(
        [...body.slots.map((s) => s.startAt)].sort(),
      );
      expect(statusAt('09:30')).toBe('UNAVAILABLE'); // starts before now + 30'
      expect(statusAt('10:00')).toBe('AVAILABLE');
      expect(byTime.get(local(D, '10:30').toISOString())).toMatchObject({
        status: 'HELD',
        heldByMe: false, // public route: no requester
      });
      expect(statusAt('11:00')).toBe('UNAVAILABLE'); // BLOCKED
      expect(statusAt('13:30')).toBe('BOOKED');
      expect(statusAt('14:00')).toBe('AVAILABLE');
    });

    it('marks heldByMe for the signed-in holder and ignores bad tokens on the public route', async () => {
      const login = await http()
        .post('/api/v1/auth/login')
        .send({ email: 'patient1@medibook.local', password: 'MediBook@123' })
        .expect(200);
      const { accessToken, user } = login.body.data as {
        accessToken: string;
        user: { id: string };
      };
      const mySlotId = (await slotAt(D, '14:00')).id;
      await hold(mySlotId, user.id);
      const at = (slots: { startAt: string }[], hhmm: string) =>
        slots.find((s) => s.startAt === local(D, hhmm).toISOString());

      const mine = await http()
        .get(`/api/v1/doctors/${doctorId}/slots`)
        .query({ date: D })
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(at(mine.body.data.slots, '14:00')).toMatchObject({ status: 'HELD', heldByMe: true });
      expect(at(mine.body.data.slots, '10:30')).toMatchObject({ status: 'HELD', heldByMe: false });

      const bad = await http()
        .get(`/api/v1/doctors/${doctorId}/slots`)
        .query({ date: D })
        .set('Authorization', 'Bearer not-a-jwt')
        .expect(200);
      expect(at(bad.body.data.slots, '14:00')).toMatchObject({ status: 'HELD', heldByMe: false });
      await redis.del(slotHoldKey(mySlotId)); // later tests count 14:00 as free
    });

    it('returns UNAVAILABLE beyond the booking horizon and an empty day without slots', async () => {
      const beyond = addDays(D, OPEN_DAYS + 1);
      await prisma.slot.create({
        data: { doctorId, startAt: local(beyond, '10:00'), endAt: local(beyond, '10:30') },
      });
      const res = await http().get(`/api/v1/doctors/${doctorId}/slots`).query({ date: beyond });
      expect(res.status).toBe(200);
      expect(res.body.data.slots).toHaveLength(1);
      expect(res.body.data.slots[0].status).toBe('UNAVAILABLE');

      const empty = await http()
        .get(`/api/v1/doctors/${doctorId}/slots`)
        .query({ date: addDays(D, -5) });
      expect(empty.body.data.slots).toEqual([]);
    });

    it('validates input and 404s unknown or inactive doctors', async () => {
      const bad = await http()
        .get(`/api/v1/doctors/${doctorId}/slots`)
        .query({ date: '2026-02-30' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_FAILED');
      const badFormat = await http().get(`/api/v1/doctors/${doctorId}/slots`).query({ date: 'x' });
      expect(badFormat.status).toBe(400);
      const badMonth = await http()
        .get(`/api/v1/doctors/${doctorId}/availability`)
        .query({ month: '2026-13' });
      expect(badMonth.status).toBe(400);

      const unknown = await http().get('/api/v1/doctors/nope/slots').query({ date: D });
      expect(unknown.status).toBe(404);
      expect(unknown.body.error.code).toBe('NOT_FOUND');

      const profile = await prisma.doctorProfile.findUniqueOrThrow({
        where: { id: doctorId },
        select: { userId: true },
      });
      await prisma.user.update({ where: { id: profile.userId }, data: { isActive: false } });
      try {
        const inactive = await http().get(`/api/v1/doctors/${doctorId}/slots`).query({ date: D });
        expect(inactive.status).toBe(404);
        const inactiveAvail = await http()
          .get(`/api/v1/doctors/${doctorId}/availability`)
          .query({ month: D.slice(0, 7) });
        expect(inactiveAvail.status).toBe(404);
      } finally {
        await prisma.user.update({ where: { id: profile.userId }, data: { isActive: true } });
      }
    });

    it('counts bookable slots per clinic day in one month', async () => {
      const month = D.slice(0, 7);
      const res = await http().get(`/api/v1/doctors/${doctorId}/availability`).query({ month });
      expect(res.status).toBe(200);

      const { lastDay } = monthBounds(month);
      const horizonLast = addDays(D, OPEN_DAYS);
      const expected: { date: string; availableCount: number }[] = [];
      for (let day = D; day <= lastDay && day <= horizonLast; day = addDays(day, 1)) {
        // D: 11 created - 09:30 too soon - held 10:30 - blocked 11:00 - booked 13:30 = 7.
        expected.push({ date: day, availableCount: day === D ? 7 : 14 });
      }
      expect(res.body.data).toEqual({ month, days: expected });

      const past = await http()
        .get(`/api/v1/doctors/${doctorId}/availability`)
        .query({ month: '2020-01' });
      expect(past.body.data).toEqual({ month: '2020-01', days: [] });
    });
  });

  describe('regeneration', () => {
    it('drops removed shifts but keeps held (BLOCKED) and booked slots; ids stay stable', async () => {
      const horizonEnd = local(addDays(D, OPEN_DAYS + 1), '00:00');
      const morningBefore = (await futureSlots()).filter(
        (s) =>
          s.startAt < horizonEnd &&
          s.startAt.getTime() < local(clinicDateOf(s.startAt, TZ), '12:00').getTime(),
      );
      const heldAfternoon = await slotAt(addDays(D, 1), '14:00');
      await hold(heldAfternoon.id, 'someone-else');

      await prisma.weeklySchedule.deleteMany({
        where: { doctorId, startTime: AFTERNOON.startTime },
      });
      const result = await generation.regenerateDoctor(doctorId);

      const booked = await slotAt(D, '13:30');
      expect(booked.status).toBe('BOOKED');
      expect(result.bookedConflicts).toEqual([booked.id]);
      expect(result.heldSkipped).toBe(1);
      expect((await slotAt(addDays(D, 1), '14:00')).status).toBe('BLOCKED');

      const after = await futureSlots();
      const afternoon = after.filter(
        (s) => s.startAt.getTime() >= local(clinicDateOf(s.startAt, TZ), '12:00').getTime(),
      );
      expect(afternoon.map((s) => s.id).sort()).toEqual([booked.id, heldAfternoon.id].sort());
      // Beyond-horizon leftover was free: deleted.
      expect(after.some((s) => s.startAt >= horizonEnd)).toBe(false);
      // Untouched morning slots keep their ids; the manually BLOCKED 11:00 matches the schedule
      // again and is re-opened.
      const morningAfter = after.filter((s) => !afternoon.includes(s));
      expect(morningAfter.map((s) => s.id).sort()).toEqual(morningBefore.map((s) => s.id).sort());
      expect((await slotAt(D, '11:00')).status).toBe('AVAILABLE');
    });

    it('applies partial and full-day exceptions; history slots are blocked, then re-opened', async () => {
      const partialDay = addDays(D, 2);
      const fullDay = addDays(D, 3);
      const historySlot = await slotAt(fullDay, '09:00');
      await prisma.appointment.create({
        data: {
          code: `E2E-${Date.now()}`,
          patientId,
          doctorId,
          slotId: historySlot.id,
          status: 'EXPIRED',
          priceAtBooking: 200_000,
        },
      });
      const exceptions = await prisma.$transaction([
        prisma.scheduleException.create({
          data: {
            doctorId,
            date: new Date(`${partialDay}T00:00:00Z`),
            startTime: '08:00',
            endTime: '09:00',
          },
        }),
        prisma.scheduleException.create({
          data: { doctorId, date: new Date(`${fullDay}T00:00:00Z`) },
        }),
      ]);

      await generation.regenerateDoctor(doctorId);
      const onDay = async (day: string) =>
        prisma.slot.findMany({
          where: {
            doctorId,
            startAt: { gte: local(day, '00:00'), lt: local(addDays(day, 1), '00:00') },
          },
          orderBy: { startAt: 'asc' },
        });
      const partial = await onDay(partialDay);
      expect(partial.map((s) => clinicTime(s.startAt))).toEqual([
        '09:00',
        '09:30',
        '10:00',
        '10:30',
        '11:00',
      ]);
      const full = await onDay(fullDay);
      expect(full.map((s) => [s.id, s.status])).toEqual([[historySlot.id, 'BLOCKED']]);

      await prisma.scheduleException.deleteMany({
        where: { id: { in: exceptions.map((e) => e.id) } },
      });
      await generation.regenerateDoctor(doctorId);
      expect((await onDay(partialDay)).map((s) => clinicTime(s.startAt))).toEqual([
        '08:00',
        '08:30',
        '09:00',
        '09:30',
        '10:00',
        '10:30',
        '11:00',
      ]);
      const reopened = await onDay(fullDay);
      expect(reopened).toHaveLength(7);
      expect(reopened.find((s) => s.id === historySlot.id)?.status).toBe('AVAILABLE');
    });

    it('changing slotDurationMin leaves no overlapping bookable slots', async () => {
      const heldMorning = await slotAt(D, '10:30');
      await prisma.doctorProfile.update({ where: { id: doctorId }, data: { slotDurationMin: 20 } });
      const result = await generation.regenerateDoctor(doctorId);
      expect(result.created).toBeGreaterThan(0);

      const after = await futureSlots();
      const open = after.filter((s) => s.status !== 'BLOCKED');
      for (let i = 1; i < open.length; i++) {
        expect(open[i]!.startAt.getTime()).toBeGreaterThanOrEqual(open[i - 1]!.endAt.getTime());
      }
      const avail = open.filter((s) => s.status === 'AVAILABLE');
      expect(avail.every((s) => s.endAt.getTime() - s.startAt.getTime() === 20 * 60_000)).toBe(
        true,
      );
      // The held 30-minute slot survives as BLOCKED; the BOOKED one is untouched.
      expect(after.find((s) => s.id === heldMorning.id)?.status).toBe('BLOCKED');
      expect((await slotAt(D, '13:30')).status).toBe('BOOKED');
      // A typical day: 08:00..11:00 every 20 minutes = 10 slots.
      const day = addDays(D, 5);
      const slots = after.filter((s) => clinicDateOf(s.startAt, TZ) === day);
      expect(slots.map((s) => clinicTime(s.startAt))).toEqual([
        '08:00',
        '08:20',
        '08:40',
        '09:00',
        '09:20',
        '09:40',
        '10:00',
        '10:20',
        '10:40',
        '11:00',
      ]);
    });

    it('not accepting bookings removes only free future slots', async () => {
      await prisma.doctorProfile.update({
        where: { id: doctorId },
        data: { isAcceptingBookings: false },
      });
      await generation.regenerateDoctor(doctorId);
      const left = await futureSlots();
      // Kept: BOOKED 13:30 (D); held 10:30 (D) and 14:00 (D+1), both BLOCKED; the 30-minute
      // history slot (has an appointment, BLOCKED by the duration change).
      expect(left.map((s) => s.status).sort()).toEqual(['BLOCKED', 'BLOCKED', 'BLOCKED', 'BOOKED']);

      const res = await http()
        .get(`/api/v1/doctors/${doctorId}/availability`)
        .query({ month: D.slice(0, 7) });
      expect(res.body.data.days).toEqual([]);
    });
  });

  it('a patient hold racing regeneration is never deleted', async () => {
    await prisma.doctorProfile.update({
      where: { id: doctorId },
      data: { isAcceptingBookings: true, slotDurationMin: 30 },
    });
    await prisma.weeklySchedule.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ doctorId, dayOfWeek, ...AFTERNOON })),
    });
    await generation.regenerateDoctor(doctorId);
    const afternoon = (await futureSlots()).filter(
      (s) =>
        s.status === 'AVAILABLE' &&
        s.startAt.getTime() >= local(clinicDateOf(s.startAt, TZ), '12:00').getTime(),
    );
    expect(afternoon.length).toBeGreaterThan(100);

    await prisma.weeklySchedule.deleteMany({ where: { doctorId, startTime: AFTERNOON.startTime } });
    const won: string[] = [];
    const patients = (async () => {
      for (const s of afternoon) {
        const key = slotHoldKey(s.id);
        holdKeys.push(key);
        const ok = await redis.set(
          key,
          patientHoldValue(`race${s.id}`, 'racer'),
          'PX',
          600_000,
          'NX',
        );
        if (ok === 'OK') won.push(s.id);
      }
    })();
    const [result] = await Promise.all([generation.regenerateDoctor(doctorId), patients]);

    const remaining = new Set(
      (await prisma.slot.findMany({ where: { id: { in: won } }, select: { id: true } })).map(
        (s) => s.id,
      ),
    );
    expect(won.filter((id) => !remaining.has(id))).toEqual([]);
    expect(result.deleted + result.heldSkipped).toBe(afternoon.length);
  });

  it('upserts the daily generate-slots scheduler in clinic time and enqueues a boot run', async () => {
    const queue = app.get<Queue>(getQueueToken(QueueName.BOOKING));
    const realClock = new Clock();
    await new SlotsScheduler(queue, app.get(AppConfigService), realClock).onApplicationBootstrap();
    const scheduler = await queue.getJobScheduler(GENERATE_SLOTS_SCHEDULER_ID);
    expect(scheduler).toMatchObject({ pattern: GENERATE_SLOTS_CRON, tz: TZ });
    const today = clinicDateOf(realClock.now(), TZ).replaceAll('-', '');
    expect(await queue.getJob(`generate-slots-${today}`)).toBeDefined();
  });
});

/** Removes appointments of test doctors (FK RESTRICT), then the test users (cascade). */
async function deleteTestData(prisma: PrismaService): Promise<void> {
  await prisma.appointment.deleteMany({
    where: { doctor: { user: { email: { endsWith: `@${TEST_EMAIL_DOMAIN}` } } } },
  });
  await deleteTestUsers(prisma);
}

function clinicTime(d: Date): string {
  return d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
}
