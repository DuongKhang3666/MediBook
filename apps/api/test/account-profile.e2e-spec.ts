/**
 * NEXT_STEPS P1-1..P1-3: account details, patient health profile and avatar (storage faked).
 * Test users use TEST_EMAIL_DOMAIN and are removed in afterAll.
 */
import './slots/worker-off';
import { Role } from '@medibook/shared';
import { AvatarStorage, type StoredObject } from '../src/infra/storage/object-storage';
import { TokenService } from '../src/modules/auth/token.service';
import { createTestApp, deleteTestUsers, type TestContext, uniqueEmail } from './utils/auth-app';

const PUBLIC_BASE = 'http://avatars.test/medibook-avatars';

describe('Account profile, health profile and avatar (e2e)', () => {
  let ctx: TestContext;
  let tokens: TokenService;
  const objects = new Map<string, StoredObject>();
  const deleted: string[] = [];
  let patient: { userId: string; token: string };
  let otherPatient: { userId: string; token: string };
  let doctor: { userId: string; token: string };

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    ctx = await createTestApp();
    Object.assign(ctx.app.get(AvatarStorage), {
      configured: true,
      presignPut: (key: string) =>
        Promise.resolve({ url: `https://fake/put/${key}`, expiresAt: new Date(Date.now() + 1e5) }),
      head: (key: string) => Promise.resolve(objects.get(key) ?? null),
      delete: (key: string) => {
        deleted.push(key);
        objects.delete(key);
        return Promise.resolve();
      },
      publicUrl: (key: string) => `${PUBLIC_BASE}/${key}`,
      keyFromUrl: (url: string) =>
        url.startsWith(`${PUBLIC_BASE}/`) ? url.slice(PUBLIC_BASE.length + 1) : null,
    });
    tokens = ctx.app.get(TokenService);
    patient = await createUser('acc-pat', Role.PATIENT);
    otherPatient = await createUser('acc-pat2', Role.PATIENT);
    doctor = await createUser('acc-doc', Role.DOCTOR);
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.prisma.auditLog.deleteMany({
        where: { actorId: { in: [patient?.userId, otherPatient?.userId].filter(Boolean) } },
      });
      await deleteTestUsers(ctx.prisma);
      await ctx.app.close();
    }
  });

  async function createUser(label: string, role: Role) {
    const user = await ctx.prisma.user.create({
      data: {
        email: uniqueEmail(label),
        fullName: `Người dùng ${label}`,
        role,
        emailVerifiedAt: new Date(),
        ...(role === Role.PATIENT ? { patientProfile: { create: {} } } : {}),
      },
      select: { id: true, role: true, tokenVersion: true },
    });
    return { userId: user.id, token: tokens.signAccessToken(user) };
  }

  describe('PATCH /users/me', () => {
    it('updates name and phone, and clears the phone with null', async () => {
      const res = await ctx
        .http()
        .patch('/api/v1/users/me')
        .set(auth(patient.token))
        .send({ fullName: '  Trần Thị B ', phone: '0912345678' })
        .expect(200);
      expect(res.body.data).toMatchObject({ fullName: 'Trần Thị B', phone: '0912345678' });

      const cleared = await ctx
        .http()
        .patch('/api/v1/users/me')
        .set(auth(patient.token))
        .send({ phone: null })
        .expect(200);
      expect(cleared.body.data).toMatchObject({ fullName: 'Trần Thị B', phone: null });
    });

    it('rejects an invalid phone', async () => {
      await ctx
        .http()
        .patch('/api/v1/users/me')
        .set(auth(patient.token))
        .send({ phone: '123' })
        .expect(400);
    });
  });

  describe('patient health profile', () => {
    const profile = {
      dateOfBirth: '1990-05-20',
      gender: 'FEMALE',
      address: '12 Lê Lợi, Quận 1',
      insuranceNumber: 'dn4797915456789',
      bloodType: 'O+',
      allergies: 'Penicillin',
      emergencyContact: 'Mẹ: 0912345678',
    };

    it('starts empty, then stores a full replacement and audits it', async () => {
      const empty = await ctx
        .http()
        .get('/api/v1/users/me/patient-profile')
        .set(auth(patient.token))
        .expect(200);
      expect(empty.body.data).toMatchObject({ dateOfBirth: null, allergies: null });

      const saved = await ctx
        .http()
        .put('/api/v1/users/me/patient-profile')
        .set(auth(patient.token))
        .send(profile)
        .expect(200);
      expect(saved.body.data).toEqual({ ...profile, insuranceNumber: 'DN4797915456789' });

      const again = await ctx
        .http()
        .get('/api/v1/users/me/patient-profile')
        .set(auth(patient.token))
        .expect(200);
      expect(again.body.data.dateOfBirth).toBe('1990-05-20');

      const audits = await ctx.prisma.auditLog.findMany({
        where: { actorId: patient.userId, action: 'patient-profile.update' },
      });
      expect(audits).toHaveLength(1);
      // Health data never goes into the audit trail.
      expect(audits[0]?.metadata).toBeNull();
    });

    it('clears fields sent as empty strings', async () => {
      const res = await ctx
        .http()
        .put('/api/v1/users/me/patient-profile')
        .set(auth(patient.token))
        .send({ ...profile, allergies: '', bloodType: '', dateOfBirth: '' })
        .expect(200);
      expect(res.body.data).toMatchObject({ allergies: null, bloodType: null, dateOfBirth: null });
    });

    it('keeps each patient to their own profile', async () => {
      const res = await ctx
        .http()
        .get('/api/v1/users/me/patient-profile')
        .set(auth(otherPatient.token))
        .expect(200);
      expect(res.body.data).toMatchObject({ address: null, insuranceNumber: null });
    });

    it('is patient-only and validates input', async () => {
      await ctx.http().get('/api/v1/users/me/patient-profile').set(auth(doctor.token)).expect(403);
      await ctx
        .http()
        .put('/api/v1/users/me/patient-profile')
        .set(auth(patient.token))
        .send({ dateOfBirth: '2999-01-01', bloodType: 'C+' })
        .expect(400);
      await ctx.http().get('/api/v1/users/me/patient-profile').expect(401);
    });
  });

  describe('avatar', () => {
    async function uploadUrl(token: string, mimeType = 'image/png', sizeBytes = 1000) {
      const res = await ctx
        .http()
        .post('/api/v1/users/me/avatar/upload-url')
        .set(auth(token))
        .send({ mimeType, sizeBytes })
        .expect(201);
      return res.body.data as { uploadUrl: string; fileKey: string };
    }

    it('rejects SVG and oversized images before signing', async () => {
      for (const body of [
        { mimeType: 'image/svg+xml', sizeBytes: 100 },
        { mimeType: 'image/png', sizeBytes: 3 * 1024 * 1024 },
      ]) {
        await ctx
          .http()
          .post('/api/v1/users/me/avatar/upload-url')
          .set(auth(doctor.token))
          .send(body)
          .expect(400);
      }
    });

    it('sets the avatar after checking the stored object, and replaces the old one', async () => {
      const first = await uploadUrl(doctor.token);
      expect(first.fileKey).toMatch(new RegExp(`^avatars/${doctor.userId}/[\\w-]+\\.png$`));

      // Not uploaded yet.
      await ctx
        .http()
        .patch('/api/v1/users/me/avatar')
        .set(auth(doctor.token))
        .send({ fileKey: first.fileKey })
        .expect(422);

      objects.set(first.fileKey, { sizeBytes: 1000, mimeType: 'image/png' });
      const set = await ctx
        .http()
        .patch('/api/v1/users/me/avatar')
        .set(auth(doctor.token))
        .send({ fileKey: first.fileKey })
        .expect(200);
      expect(set.body.data.avatarUrl).toBe(`${PUBLIC_BASE}/${first.fileKey}`);

      const second = await uploadUrl(doctor.token, 'image/webp');
      objects.set(second.fileKey, { sizeBytes: 2000, mimeType: 'image/webp' });
      await ctx
        .http()
        .patch('/api/v1/users/me/avatar')
        .set(auth(doctor.token))
        .send({ fileKey: second.fileKey })
        .expect(200);
      expect(deleted).toContain(first.fileKey);

      const removed = await ctx
        .http()
        .delete('/api/v1/users/me/avatar')
        .set(auth(doctor.token))
        .expect(200);
      expect(removed.body.data.avatarUrl).toBeNull();
      expect(deleted).toContain(second.fileKey);
    });

    it("refuses another user's key and path tricks", async () => {
      const theirs = await uploadUrl(otherPatient.token);
      objects.set(theirs.fileKey, { sizeBytes: 1000, mimeType: 'image/png' });
      for (const fileKey of [theirs.fileKey, `avatars/${patient.userId}/../x.png`]) {
        await ctx
          .http()
          .patch('/api/v1/users/me/avatar')
          .set(auth(patient.token))
          .send({ fileKey })
          .expect(422);
      }
    });

    it('deletes a stored object whose real type or size is not allowed', async () => {
      const wrongType = await uploadUrl(patient.token);
      objects.set(wrongType.fileKey, { sizeBytes: 1000, mimeType: 'text/html' });
      await ctx
        .http()
        .patch('/api/v1/users/me/avatar')
        .set(auth(patient.token))
        .send({ fileKey: wrongType.fileKey })
        .expect(422);
      expect(deleted).toContain(wrongType.fileKey);

      const tooBig = await uploadUrl(patient.token);
      objects.set(tooBig.fileKey, { sizeBytes: 5 * 1024 * 1024, mimeType: 'image/png' });
      await ctx
        .http()
        .patch('/api/v1/users/me/avatar')
        .set(auth(patient.token))
        .send({ fileKey: tooBig.fileKey })
        .expect(413);
      expect(deleted).toContain(tooBig.fileKey);
    });

    it('keeps a Google photo untouched when the avatar is removed', async () => {
      await ctx.prisma.user.update({
        where: { id: otherPatient.userId },
        data: { avatarUrl: 'https://lh3.googleusercontent.com/a/photo' },
      });
      const before = deleted.length;
      await ctx.http().delete('/api/v1/users/me/avatar').set(auth(otherPatient.token)).expect(200);
      expect(deleted).toHaveLength(before);
    });
  });
});
