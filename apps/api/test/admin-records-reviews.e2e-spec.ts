/**
 * Phase 6 (main session): reviews, medical records (storage faked), admin catalog/users/payments,
 * stats and audit logs. Test users use TEST_EMAIL_DOMAIN and are removed in afterAll.
 */
import './slots/worker-off';
import { Role } from '@medibook/shared';
import { AppointmentStatus, PaymentStatus } from '@prisma/client';
import { ObjectStorage, type StoredObject } from '../src/infra/storage/object-storage';
import { TokenService } from '../src/modules/auth/token.service';
import {
  createTestApp,
  deleteTestUsers,
  SEED_ACCOUNTS,
  TEST_EMAIL_DOMAIN,
  type TestContext,
  uniqueEmail,
} from './utils/auth-app';

/** In-memory bucket: tests "upload" by putting objects here. */
class FakeStorage {
  configured = true;
  readonly objects = new Map<string, StoredObject>();
  readonly deleted: string[] = [];
  presignPut(key: string) {
    return Promise.resolve({
      url: `https://fake/put/${key}`,
      expiresAt: new Date(Date.now() + 600_000),
    });
  }
  presignGet(key: string) {
    return Promise.resolve({
      url: `https://fake/get/${key}`,
      expiresAt: new Date(Date.now() + 300_000),
    });
  }
  head(key: string) {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
  delete(key: string) {
    this.deleted.push(key);
    this.objects.delete(key);
    return Promise.resolve();
  }
}

describe('Phase 6: reviews, records, admin (e2e)', () => {
  let ctx: TestContext;
  let tokens: TokenService;
  const storage = new FakeStorage();
  let admin: { id: string; token: string };
  let doctor: { userId: string; doctorId: string; token: string };
  let otherDoctor: { userId: string; doctorId: string; token: string };
  let patient: { userId: string; patientId: string; token: string };
  let otherPatient: { userId: string; patientId: string; token: string };
  let specialtyId: string;
  let minute = 0;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    ctx = await createTestApp();
    // Swap the S3 client for the fake on the live singleton.
    Object.assign(ctx.app.get(ObjectStorage), {
      configured: true,
      presignPut: storage.presignPut.bind(storage),
      presignGet: storage.presignGet.bind(storage),
      head: storage.head.bind(storage),
      delete: storage.delete.bind(storage),
    });
    tokens = ctx.app.get(TokenService);
    const adminRow = await ctx.prisma.user.findUniqueOrThrow({
      where: { email: SEED_ACCOUNTS.ADMIN },
      select: { id: true, role: true, tokenVersion: true },
    });
    admin = { id: adminRow.id, token: tokens.signAccessToken(adminRow) };
    specialtyId = (await ctx.prisma.specialty.findFirstOrThrow({ select: { id: true } })).id;
    doctor = await createDoctor('rev-doc');
    otherDoctor = await createDoctor('rev-doc2');
    patient = await createPatient('rev-pat');
    otherPatient = await createPatient('rev-pat2');
  });

  afterAll(async () => {
    if (ctx) {
      const testEmail = { endsWith: `@${TEST_EMAIL_DOMAIN}` };
      const appts = await ctx.prisma.appointment.findMany({
        where: {
          OR: [
            { patient: { user: { email: testEmail } } },
            { doctor: { user: { email: testEmail } } },
          ],
        },
        select: { id: true },
      });
      const ids = appts.map((a) => a.id);
      await ctx.prisma.review.deleteMany({ where: { appointmentId: { in: ids } } });
      await ctx.prisma.medicalRecord.deleteMany({
        where: { patient: { user: { email: testEmail } } },
      });
      await ctx.prisma.payment.deleteMany({ where: { appointmentId: { in: ids } } });
      await ctx.prisma.appointment.deleteMany({ where: { id: { in: ids } } });
      await ctx.prisma.specialty.deleteMany({ where: { slug: { startsWith: 'e2e-' } } });
      await deleteTestUsers(ctx.prisma);
      await ctx.app.close();
    }
  });

  async function createDoctor(label: string) {
    const user = await ctx.prisma.user.create({
      data: {
        email: uniqueEmail(label),
        fullName: `BS ${label}`,
        role: Role.DOCTOR,
        emailVerifiedAt: new Date(),
        doctorProfile: { create: { specialtyId, title: 'BS', consultationFee: 200_000 } },
      },
      select: { id: true, role: true, tokenVersion: true, doctorProfile: { select: { id: true } } },
    });
    return {
      userId: user.id,
      doctorId: user.doctorProfile?.id ?? '',
      token: tokens.signAccessToken(user),
    };
  }

  async function createPatient(label: string) {
    const user = await ctx.prisma.user.create({
      data: {
        email: uniqueEmail(label),
        fullName: `Bệnh nhân ${label}`,
        role: Role.PATIENT,
        emailVerifiedAt: new Date(),
        patientProfile: { create: {} },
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

  /** An appointment in the past with the given status, plus an optional SUCCEEDED payment. */
  async function appointment(
    status: AppointmentStatus,
    opts: { doctorId?: string; patientId?: string; paid?: number; startAt?: Date } = {},
  ) {
    minute += 30;
    const startAt = opts.startAt ?? new Date(Date.now() - 3 * 24 * 3600_000 + minute * 60_000);
    const slot = await ctx.prisma.slot.create({
      data: {
        doctorId: opts.doctorId ?? doctor.doctorId,
        startAt,
        endAt: new Date(startAt.getTime() + 30 * 60_000),
        status: 'BOOKED',
      },
    });
    const appt = await ctx.prisma.appointment.create({
      data: {
        code: `E2E6${Date.now()}${minute}`,
        patientId: opts.patientId ?? patient.patientId,
        doctorId: opts.doctorId ?? doctor.doctorId,
        slotId: slot.id,
        status,
        priceAtBooking: 200_000,
        confirmedAt: status === AppointmentStatus.PENDING_PAYMENT ? null : startAt,
      },
    });
    if (opts.paid) {
      await ctx.prisma.payment.create({
        data: {
          appointmentId: appt.id,
          provider: 'VNPAY',
          status: PaymentStatus.SUCCEEDED,
          amount: opts.paid,
          txnRef: `E2E6${appt.id}`,
          expiresAt: new Date(),
          paidAt: new Date(),
        },
      });
    }
    return appt;
  }

  describe('reviews', () => {
    it('reviews a COMPLETED appointment once and updates the doctor rating', async () => {
      const a1 = await appointment(AppointmentStatus.COMPLETED);
      const a2 = await appointment(AppointmentStatus.COMPLETED);
      await ctx
        .http()
        .post(`/api/v1/appointments/${a1.id}/review`)
        .set(auth(patient.token))
        .send({ rating: 5, comment: 'Bác sĩ tận tình' })
        .expect(201);
      await ctx
        .http()
        .post(`/api/v1/appointments/${a2.id}/review`)
        .set(auth(patient.token))
        .send({ rating: 4 })
        .expect(201);
      const dup = await ctx
        .http()
        .post(`/api/v1/appointments/${a1.id}/review`)
        .set(auth(patient.token))
        .send({ rating: 1 })
        .expect(409);
      expect(dup.body.error.code).toBe('REVIEW_ALREADY_EXISTS');
      const d = await ctx.prisma.doctorProfile.findUniqueOrThrow({
        where: { id: doctor.doctorId },
      });
      expect(d.ratingCount).toBe(2);
      expect(d.ratingAvg).toBe(4.5);
    });

    it('rejects a review before completion (409) and of another patient (404)', async () => {
      const confirmed = await appointment(AppointmentStatus.CONFIRMED);
      const res = await ctx
        .http()
        .post(`/api/v1/appointments/${confirmed.id}/review`)
        .set(auth(patient.token))
        .send({ rating: 5 })
        .expect(409);
      expect(res.body.error.code).toBe('REVIEW_NOT_ALLOWED');
      const done = await appointment(AppointmentStatus.COMPLETED);
      await ctx
        .http()
        .post(`/api/v1/appointments/${done.id}/review`)
        .set(auth(otherPatient.token))
        .send({ rating: 5 })
        .expect(404);
      await ctx
        .http()
        .post(`/api/v1/appointments/${done.id}/review`)
        .set(auth(patient.token))
        .send({ rating: 6 })
        .expect(400);
    });
  });

  describe('medical records', () => {
    async function uploadAsPatient(token: string, title: string, mimeType = 'application/pdf') {
      // Returns the created record (expects 201).
      const url = await ctx
        .http()
        .post('/api/v1/records/upload-url')
        .set(auth(token))
        .send({ mimeType, sizeBytes: 1234 })
        .expect(201);
      const { fileKey } = url.body.data as { fileKey: string };
      storage.objects.set(fileKey, { sizeBytes: 1234, mimeType });
      return ctx
        .http()
        .post('/api/v1/records')
        .set(auth(token))
        .send({ fileKey, title })
        .expect(201);
    }

    it('patient uploads, lists, downloads (audited) and deletes a record', async () => {
      const created = await uploadAsPatient(patient.token, 'Xét nghiệm máu');
      const record = created.body.data as { id: string; uploadedBy: string };
      expect(record.uploadedBy).toBe('PATIENT');

      const list = await ctx.http().get('/api/v1/records').set(auth(patient.token)).expect(200);
      expect((list.body.data as { id: string }[]).map((r) => r.id)).toContain(record.id);

      const dl = await ctx
        .http()
        .get(`/api/v1/records/${record.id}/download-url`)
        .set(auth(patient.token))
        .expect(200);
      expect(dl.body.data.url).toMatch(/^https:\/\/fake\/get\/records\//);
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: 'record.view', entityId: record.id, actorId: patient.userId },
        }),
      ).toBe(1);

      await ctx
        .http()
        .get(`/api/v1/records/${record.id}/download-url`)
        .set(auth(otherPatient.token))
        .expect(404);
      await ctx.http().delete(`/api/v1/records/${record.id}`).set(auth(patient.token)).expect(204);
      expect(await ctx.prisma.medicalRecord.count({ where: { id: record.id } })).toBe(0);
    });

    it('refuses metadata for a missing object, a foreign key or a wrong type', async () => {
      const missing = await ctx
        .http()
        .post('/api/v1/records')
        .set(auth(patient.token))
        .send({ fileKey: `records/${patient.patientId}/p-nothing.pdf`, title: 'x' })
        .expect(422);
      expect(missing.body.error.code).toBe('RECORD_FILE_MISSING');
      // Another patient's prefix.
      await ctx
        .http()
        .post('/api/v1/records')
        .set(auth(patient.token))
        .send({ fileKey: `records/${otherPatient.patientId}/p-x.pdf`, title: 'x' })
        .expect(422);
      // Stored object turned out to be HTML.
      const url = await ctx
        .http()
        .post('/api/v1/records/upload-url')
        .set(auth(patient.token))
        .send({ mimeType: 'image/png', sizeBytes: 10 })
        .expect(201);
      storage.objects.set(url.body.data.fileKey as string, {
        sizeBytes: 10,
        mimeType: 'text/html',
      });
      const bad = await ctx
        .http()
        .post('/api/v1/records')
        .set(auth(patient.token))
        .send({ fileKey: url.body.data.fileKey, title: 'x' })
        .expect(422);
      expect(bad.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
      await ctx
        .http()
        .post('/api/v1/records/upload-url')
        .set(auth(patient.token))
        .send({ mimeType: 'text/html', sizeBytes: 10 })
        .expect(400);
    });

    it('doctor sees records only of patients with an appointment, and attaches files', async () => {
      const created = await uploadAsPatient(otherPatient.token, 'Đơn thuốc cũ');
      const recordId = created.body.data.id as string;
      // No shared appointment yet.
      await ctx
        .http()
        .get(`/api/v1/doctor/patients/${otherPatient.patientId}/records`)
        .set(auth(doctor.token))
        .expect(404);
      await ctx
        .http()
        .get(`/api/v1/doctor/records/${recordId}/download-url`)
        .set(auth(doctor.token))
        .expect(404);

      const visit = await appointment(AppointmentStatus.CHECKED_IN, {
        patientId: otherPatient.patientId,
      });
      const list = await ctx
        .http()
        .get(`/api/v1/doctor/patients/${otherPatient.patientId}/records`)
        .set(auth(doctor.token))
        .expect(200);
      expect((list.body.data as { id: string }[]).map((r) => r.id)).toContain(recordId);
      await ctx
        .http()
        .get(`/api/v1/doctor/records/${recordId}/download-url`)
        .set(auth(doctor.token))
        .expect(200);
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: 'record.view', entityId: recordId, actorId: doctor.userId },
        }),
      ).toBe(1);
      // Another doctor still cannot.
      await ctx
        .http()
        .get(`/api/v1/doctor/records/${recordId}/download-url`)
        .set(auth(otherDoctor.token))
        .expect(404);

      const url = await ctx
        .http()
        .post(`/api/v1/doctor/appointments/${visit.id}/records/upload-url`)
        .set(auth(doctor.token))
        .send({ mimeType: 'image/jpeg', sizeBytes: 2048 })
        .expect(201);
      storage.objects.set(url.body.data.fileKey as string, {
        sizeBytes: 2048,
        mimeType: 'image/jpeg',
      });
      const attached = await ctx
        .http()
        .post(`/api/v1/doctor/appointments/${visit.id}/records`)
        .set(auth(doctor.token))
        .send({ fileKey: url.body.data.fileKey, title: 'Kết quả siêu âm' })
        .expect(201);
      expect(attached.body.data.uploadedBy).toBe('DOCTOR');
      expect(attached.body.data.appointmentId).toBe(visit.id);
      // The patient cannot delete the doctor's attachment.
      await ctx
        .http()
        .delete(`/api/v1/records/${attached.body.data.id}`)
        .set(auth(otherPatient.token))
        .expect(403);
    });
  });

  describe('admin', () => {
    it('is admin-only', async () => {
      await ctx.http().get('/api/v1/admin/users').set(auth(patient.token)).expect(403);
      await ctx.http().get('/api/v1/admin/stats/overview').set(auth(doctor.token)).expect(403);
    });

    it('CRUDs specialties; refuses to delete one in use', async () => {
      const slug = `e2e-${Date.now()}`;
      const created = await ctx
        .http()
        .post('/api/v1/admin/specialties')
        .set(auth(admin.token))
        .send({ name: `Chuyên khoa ${slug}`, slug })
        .expect(201);
      const id = created.body.data.id as string;
      await ctx
        .http()
        .post('/api/v1/admin/specialties')
        .set(auth(admin.token))
        .send({ name: `Khác ${slug}`, slug })
        .expect(409);
      const updated = await ctx
        .http()
        .patch(`/api/v1/admin/specialties/${id}`)
        .set(auth(admin.token))
        .send({ isActive: false })
        .expect(200);
      expect(updated.body.data.isActive).toBe(false);
      const used = await ctx
        .http()
        .delete(`/api/v1/admin/specialties/${specialtyId}`)
        .set(auth(admin.token))
        .expect(409);
      expect(used.body.error.code).toBe('SPECIALTY_IN_USE');
      await ctx.http().delete(`/api/v1/admin/specialties/${id}`).set(auth(admin.token)).expect(204);
      expect(await ctx.prisma.auditLog.count({ where: { entityId: id, actorId: admin.id } })).toBe(
        3,
      );
    });

    it('creates a doctor with an invite, updates and soft-deletes it', async () => {
      const email = uniqueEmail('admin-doc');
      const res = await ctx
        .http()
        .post('/api/v1/admin/doctors')
        .set(auth(admin.token))
        .send({
          email,
          fullName: 'Trần Thị Bác Sĩ',
          specialtyId,
          title: 'ThS. BS',
          consultationFee: 300_000,
        })
        .expect(201);
      const created = res.body.data as { id: string; hasPassword: boolean; isActive: boolean };
      expect(created.hasPassword).toBe(false);
      await ctx.emails.waitFor((m) => m.template === 'doctor-invite' && m.to === email);
      await ctx
        .http()
        .post('/api/v1/admin/doctors')
        .set(auth(admin.token))
        .send({ email, fullName: 'Trùng', specialtyId, title: 'BS', consultationFee: 100_000 })
        .expect(409);

      const upd = await ctx
        .http()
        .patch(`/api/v1/admin/doctors/${created.id}`)
        .set(auth(admin.token))
        .send({ consultationFee: 350_000, fullName: 'Trần Thị Bác Sĩ Mới' })
        .expect(200);
      expect(upd.body.data).toMatchObject({
        consultationFee: 350_000,
        fullName: 'Trần Thị Bác Sĩ Mới',
      });

      const del = await ctx
        .http()
        .delete(`/api/v1/admin/doctors/${created.id}`)
        .set(auth(admin.token))
        .expect(200);
      expect(del.body.data).toMatchObject({ isActive: false, isAcceptingBookings: false });
    });

    it('locks a user (sessions die) and cannot lock itself', async () => {
      const victim = await createPatient('lock-me');
      await ctx.http().get('/api/v1/users/me').set(auth(victim.token)).expect(200);
      await ctx
        .http()
        .patch(`/api/v1/admin/users/${victim.userId}`)
        .set(auth(admin.token))
        .send({ isActive: false })
        .expect(200);
      await ctx.http().get('/api/v1/users/me').set(auth(victim.token)).expect(401);
      const self = await ctx
        .http()
        .patch(`/api/v1/admin/users/${admin.id}`)
        .set(auth(admin.token))
        .send({ isActive: false })
        .expect(409);
      expect(self.body.error.code).toBe('CANNOT_MODIFY_SELF');
      const list = await ctx
        .http()
        .get('/api/v1/admin/users')
        .query({ q: 'lock-me', isActive: 'false' })
        .set(auth(admin.token))
        .expect(200);
      expect((list.body.data as { id: string }[]).map((u) => u.id)).toEqual([victim.userId]);
    });

    it('lists payments, refunds manually (audited) and rejects a second refund', async () => {
      const appt = await appointment(AppointmentStatus.CANCELLED, { paid: 200_000 });
      const payment = await ctx.prisma.payment.findFirstOrThrow({
        where: { appointmentId: appt.id },
      });
      const attention = await ctx
        .http()
        .get('/api/v1/admin/payments')
        .query({ needsAttention: 'true', pageSize: 100 })
        .set(auth(admin.token))
        .expect(200);
      expect((attention.body.data as { id: string }[]).map((p) => p.id)).toContain(payment.id);

      const refunded = await ctx
        .http()
        .post(`/api/v1/admin/payments/${payment.id}/refund`)
        .set(auth(admin.token))
        .send({ reason: 'Huỷ hộ bệnh nhân' })
        .expect(201);
      expect(refunded.body.data.status).toBe('REFUND_PENDING');
      expect(
        await ctx.prisma.auditLog.count({
          where: { action: 'payment.refund', entityId: payment.id },
        }),
      ).toBe(1);
      const again = await ctx
        .http()
        .post(`/api/v1/admin/payments/${payment.id}/refund`)
        .set(auth(admin.token))
        .send({ reason: 'Lần nữa' })
        .expect(409);
      expect(again.body.error.code).toBe('PAYMENT_NOT_REFUNDABLE');
    });

    it('computes stats and a zero-filled revenue series', async () => {
      const overview = await ctx
        .http()
        .get('/api/v1/admin/stats/overview')
        .set(auth(admin.token))
        .expect(200);
      const o = overview.body.data as {
        appointments: number;
        cancelRate: number;
        from: string;
        to: string;
      };
      expect(o.appointments).toBeGreaterThan(0);
      expect(o.cancelRate).toBeGreaterThanOrEqual(0);
      expect(o.cancelRate).toBeLessThanOrEqual(1);

      const series = await ctx
        .http()
        .get('/api/v1/admin/stats/revenue')
        .query({ groupBy: 'day' })
        .set(auth(admin.token))
        .expect(200);
      const points = series.body.data as { period: string; revenue: number }[];
      expect(points).toHaveLength(30);
      expect(points[points.length - 1]?.period).toBe(o.to);
      expect(points.every((p) => Number.isInteger(p.revenue))).toBe(true);

      const months = await ctx
        .http()
        .get('/api/v1/admin/stats/revenue')
        .query({ groupBy: 'month', from: '2026-01-15', to: '2026-03-02' })
        .set(auth(admin.token))
        .expect(200);
      expect((months.body.data as { period: string }[]).map((p) => p.period)).toEqual([
        '2026-01',
        '2026-02',
        '2026-03',
      ]);
    });

    it('lists audit logs with actor names', async () => {
      const res = await ctx
        .http()
        .get('/api/v1/admin/audit-logs')
        .query({ action: 'record.' })
        .set(auth(admin.token))
        .expect(200);
      const logs = res.body.data as { action: string; actor: { fullName: string } | null }[];
      expect(logs.length).toBeGreaterThan(0);
      expect(logs.every((l) => l.action.startsWith('record.'))).toBe(true);
      expect(logs[0]?.actor?.fullName).toBeTruthy();
    });
  });
});
