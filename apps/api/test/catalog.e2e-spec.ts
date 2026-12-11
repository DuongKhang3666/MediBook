import { ErrorCode } from '@medibook/shared';
import { BookingJobsProducer } from '../src/infra/queue/booking-jobs.producer';
import {
  clearRateLimits,
  createTestApp,
  SEED_ACCOUNTS,
  SEED_PASSWORD,
  type TestContext,
} from './utils/auth-app';

/** A seeded doctor that only this suite edits; everything is restored in afterAll. */
const DOCTOR_EMAIL = 'doctor3@medibook.local';

describe('Catalog and doctor schedule (e2e)', () => {
  let ctx: TestContext;
  let doctorToken: string;
  let patientToken: string;
  let doctorId: string;
  let regenerate: jest.SpyInstance;
  let original: {
    shifts: { dayOfWeek: number; startTime: string; endTime: string; isActive: boolean }[];
    profile: {
      bio: string | null;
      consultationFee: number;
      slotDurationMin: number;
      isAcceptingBookings: boolean;
    };
  };

  const login = async (email: string) =>
    (
      await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email, password: SEED_PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;
  const asDoctor = () => ({ Authorization: `Bearer ${doctorToken}` });

  beforeAll(async () => {
    ctx = await createTestApp();
    await clearRateLimits(ctx.redis);
    await ctx.redis.del('cache:specialties:active');
    doctorToken = await login(DOCTOR_EMAIL);
    patientToken = await login(SEED_ACCOUNTS.PATIENT);
    const profile = await ctx.prisma.doctorProfile.findFirstOrThrow({
      where: { user: { email: DOCTOR_EMAIL } },
      include: { schedules: true },
    });
    doctorId = profile.id;
    original = {
      shifts: profile.schedules.map(({ dayOfWeek, startTime, endTime, isActive }) => ({
        dayOfWeek,
        startTime,
        endTime,
        isActive,
      })),
      profile: {
        bio: profile.bio,
        consultationFee: profile.consultationFee,
        slotDurationMin: profile.slotDurationMin,
        isAcceptingBookings: profile.isAcceptingBookings,
      },
    };
    // Slot regeneration itself is covered by slots.e2e-spec; here we only check it is requested.
    regenerate = jest
      .spyOn(ctx.app.get(BookingJobsProducer), 'regenerateDoctorSlots')
      .mockResolvedValue(undefined);
  });

  beforeEach(() => regenerate.mockClear());

  afterAll(async () => {
    await ctx.prisma.$transaction([
      ctx.prisma.weeklySchedule.deleteMany({ where: { doctorId } }),
      ctx.prisma.weeklySchedule.createMany({
        data: original.shifts.map((s) => ({ doctorId, ...s })),
      }),
      ctx.prisma.scheduleException.deleteMany({ where: { doctorId } }),
      ctx.prisma.doctorProfile.update({ where: { id: doctorId }, data: original.profile }),
    ]);
    await clearRateLimits(ctx.redis);
    await ctx.redis.del('cache:specialties:active');
    regenerate.mockRestore();
    await ctx.app.close();
  });

  describe('public catalog', () => {
    it('lists active specialties and serves them from cache', async () => {
      const res = await ctx.http().get('/api/v1/specialties').expect(200);
      expect(res.body.data.length).toBeGreaterThanOrEqual(8);
      expect(res.body.data[0]).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          name: expect.any(String),
          slug: expect.any(String),
        }),
      );
      expect(await ctx.redis.exists('cache:specialties:active')).toBe(1);
    });

    it('searches doctors by specialty and name, paginated', async () => {
      const all = await ctx.http().get('/api/v1/doctors?pageSize=100').expect(200);
      expect(all.body.meta.total).toBeGreaterThanOrEqual(12);

      const doctor = all.body.data.find((d: { id: string }) => d.id === doctorId);
      const bySpecialty = await ctx
        .http()
        .get(`/api/v1/doctors?specialty=${doctor.specialty.slug}&pageSize=100`)
        .expect(200);
      expect(bySpecialty.body.data.length).toBeGreaterThan(0);
      expect(
        bySpecialty.body.data.every(
          (d: { specialty: { slug: string } }) => d.specialty.slug === doctor.specialty.slug,
        ),
      ).toBe(true);

      const word = doctor.fullName.split(' ').at(-1).toLowerCase();
      const byName = await ctx
        .http()
        .get(`/api/v1/doctors?q=${encodeURIComponent(word)}`)
        .expect(200);
      expect(byName.body.data.map((d: { id: string }) => d.id)).toContain(doctorId);

      const page2 = await ctx.http().get('/api/v1/doctors?pageSize=5&page=2').expect(200);
      expect(page2.body.data).toHaveLength(5);
      expect(page2.body.meta).toEqual({ page: 2, pageSize: 5, total: all.body.meta.total });
    });

    it('rejects invalid filters', async () => {
      await ctx.http().get('/api/v1/doctors?availableOn=2026-13-45').expect(400);
      await ctx.http().get('/api/v1/doctors?availableOn=15-12-2026').expect(400);
      await ctx.http().get('/api/v1/doctors?pageSize=1000').expect(400);
    });

    it('shows a public profile without private fields; 404 for unknown ids', async () => {
      const res = await ctx.http().get(`/api/v1/doctors/${doctorId}`).expect(200);
      expect(res.body.data).toEqual(
        expect.objectContaining({ id: doctorId, slotDurationMin: expect.any(Number) }),
      );
      expect(res.body.data).not.toHaveProperty('userId');
      expect(JSON.stringify(res.body)).not.toContain('@medibook.local');

      const missing = await ctx.http().get('/api/v1/doctors/does-not-exist').expect(404);
      expect(missing.body.error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('lists reviews (empty is fine)', async () => {
      const res = await ctx.http().get(`/api/v1/doctors/${doctorId}/reviews`).expect(200);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.meta.page).toBe(1);
    });
  });

  describe('doctor schedule', () => {
    it('is only for doctors', async () => {
      await ctx.http().get('/api/v1/doctor/schedule/weekly').expect(401);
      await ctx
        .http()
        .get('/api/v1/doctor/schedule/weekly')
        .set('Authorization', `Bearer ${patientToken}`)
        .expect(403);
    });

    it('replaces the weekly schedule and requests slot regeneration', async () => {
      const shifts = [
        { dayOfWeek: 1, startTime: '08:00', endTime: '11:30' },
        { dayOfWeek: 1, startTime: '13:30', endTime: '17:00' },
        { dayOfWeek: 6, startTime: '08:00', endTime: '12:00' },
      ];
      const res = await ctx
        .http()
        .put('/api/v1/doctor/schedule/weekly')
        .set(asDoctor())
        .send({ shifts })
        .expect(200);
      expect(res.body.data.shifts).toEqual(shifts);
      expect(regenerate).toHaveBeenCalledWith(doctorId);

      const get = await ctx
        .http()
        .get('/api/v1/doctor/schedule/weekly')
        .set(asDoctor())
        .expect(200);
      expect(get.body.data.shifts).toEqual(shifts);
    });

    it('still saves when the regeneration job cannot be enqueued', async () => {
      regenerate.mockRejectedValueOnce(new Error('Redis down'));
      const shifts = [{ dayOfWeek: 1, startTime: '08:00', endTime: '11:30' }];
      await ctx
        .http()
        .put('/api/v1/doctor/schedule/weekly')
        .set(asDoctor())
        .send({ shifts })
        .expect(200);
      expect(await ctx.prisma.weeklySchedule.count({ where: { doctorId } })).toBe(1);
    });

    it('rejects overlapping shifts without touching the stored schedule', async () => {
      const before = await ctx.prisma.weeklySchedule.count({ where: { doctorId } });
      await ctx
        .http()
        .put('/api/v1/doctor/schedule/weekly')
        .set(asDoctor())
        .send({
          shifts: [
            { dayOfWeek: 2, startTime: '08:00', endTime: '12:00' },
            { dayOfWeek: 2, startTime: '11:00', endTime: '13:00' },
          ],
        })
        .expect(400);
      expect(await ctx.prisma.weeklySchedule.count({ where: { doctorId } })).toBe(before);
      expect(regenerate).not.toHaveBeenCalled();
    });

    it('adds, lists and removes exceptions; other doctors cannot remove them', async () => {
      const date = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      const created = await ctx
        .http()
        .post('/api/v1/doctor/schedule/exceptions')
        .set(asDoctor())
        .send({ date, startTime: '08:00', endTime: '10:00', reason: 'Hội thảo' })
        .expect(201);
      expect(created.body.data).toEqual(
        expect.objectContaining({ date, startTime: '08:00', endTime: '10:00', reason: 'Hội thảo' }),
      );
      expect(regenerate).toHaveBeenCalledWith(doctorId);

      const list = await ctx
        .http()
        .get('/api/v1/doctor/schedule/exceptions')
        .set(asDoctor())
        .expect(200);
      expect(list.body.data.map((e: { id: string }) => e.id)).toContain(created.body.data.id);

      const otherDoctor = await login(SEED_ACCOUNTS.DOCTOR);
      await ctx
        .http()
        .delete(`/api/v1/doctor/schedule/exceptions/${created.body.data.id}`)
        .set('Authorization', `Bearer ${otherDoctor}`)
        .expect(404);

      await ctx
        .http()
        .delete(`/api/v1/doctor/schedule/exceptions/${created.body.data.id}`)
        .set(asDoctor())
        .expect(204);
    });

    it('rejects exceptions in the past or half-specified', async () => {
      await ctx
        .http()
        .post('/api/v1/doctor/schedule/exceptions')
        .set(asDoctor())
        .send({ date: '2020-01-01' })
        .expect(400);
      await ctx
        .http()
        .post('/api/v1/doctor/schedule/exceptions')
        .set(asDoctor())
        .send({ date: '2030-01-01', startTime: '08:00' })
        .expect(400);
    });
  });

  describe('doctor profile', () => {
    it('updates bio and fee without regenerating slots, invalidating the list cache', async () => {
      await ctx.http().get('/api/v1/doctors').expect(200);
      const res = await ctx
        .http()
        .patch('/api/v1/doctor/profile')
        .set(asDoctor())
        .send({ bio: 'Bio mới', consultationFee: 350000 })
        .expect(200);
      expect(res.body.data).toEqual(
        expect.objectContaining({ bio: 'Bio mới', consultationFee: 350000 }),
      );
      expect(regenerate).not.toHaveBeenCalled();
      expect(await ctx.redis.keys('cache:doctors:list:*')).toHaveLength(0);
    });

    it('regenerates slots when the slot length changes', async () => {
      const current = await ctx.http().get('/api/v1/doctor/profile').set(asDoctor()).expect(200);
      const next = current.body.data.slotDurationMin === 20 ? 30 : 20;
      await ctx
        .http()
        .patch('/api/v1/doctor/profile')
        .set(asDoctor())
        .send({ slotDurationMin: next })
        .expect(200);
      expect(regenerate).toHaveBeenCalledWith(doctorId);
    });

    it('validates the fee', async () => {
      await ctx
        .http()
        .patch('/api/v1/doctor/profile')
        .set(asDoctor())
        .send({ consultationFee: 123456 })
        .expect(400);
    });
  });
});
