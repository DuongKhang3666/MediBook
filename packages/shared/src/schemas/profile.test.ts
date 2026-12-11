import { describe, expect, it } from 'vitest';
import { avatarUploadUrlRequestSchema, updatePatientProfileSchema } from './profile';

describe('updatePatientProfileSchema', () => {
  it('turns empty fields into null', () => {
    expect(
      updatePatientProfileSchema.parse({
        dateOfBirth: '',
        gender: '',
        address: '  ',
        insuranceNumber: '',
        bloodType: '',
        allergies: '',
        emergencyContact: undefined,
      }),
    ).toEqual({
      dateOfBirth: null,
      gender: null,
      address: null,
      insuranceNumber: null,
      bloodType: null,
      allergies: null,
      emergencyContact: null,
    });
  });

  it('accepts a full profile and normalises the BHYT number', () => {
    const parsed = updatePatientProfileSchema.parse({
      dateOfBirth: '1990-05-20',
      gender: 'FEMALE',
      address: ' 12 Lê Lợi, Quận 1 ',
      insuranceNumber: 'dn4797915456789',
      bloodType: 'O+',
      allergies: 'Penicillin',
      emergencyContact: 'Mẹ: 0912345678',
    });
    expect(parsed.insuranceNumber).toBe('DN4797915456789');
    expect(parsed.address).toBe('12 Lê Lợi, Quận 1');
  });

  it('rejects future or impossible birth dates, bad BHYT and blood type', () => {
    const res = updatePatientProfileSchema.safeParse({
      dateOfBirth: '2999-01-01',
      insuranceNumber: '123',
      bloodType: 'C+',
      allergies: 'x'.repeat(501),
    });
    expect(res.success).toBe(false);
    const paths = res.error?.issues.map((i) => i.path.join('.'));
    expect(paths).toEqual(
      expect.arrayContaining(['dateOfBirth', 'insuranceNumber', 'bloodType', 'allergies']),
    );
    expect(updatePatientProfileSchema.safeParse({ dateOfBirth: '2000-02-30' }).success).toBe(false);
  });
});

describe('avatarUploadUrlRequestSchema', () => {
  it('allows small raster images only', () => {
    expect(
      avatarUploadUrlRequestSchema.safeParse({ mimeType: 'image/webp', sizeBytes: 1000 }).success,
    ).toBe(true);
    expect(
      avatarUploadUrlRequestSchema.safeParse({ mimeType: 'image/svg+xml', sizeBytes: 10 }).success,
    ).toBe(false);
    expect(
      avatarUploadUrlRequestSchema.safeParse({ mimeType: 'image/png', sizeBytes: 3_000_000 })
        .success,
    ).toBe(false);
  });
});
