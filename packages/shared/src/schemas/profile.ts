import { z } from 'zod';
import { Gender } from '../enums';
import { clinicDateSchema } from './common';

/** Free text from a form: trimmed, bounded, and "" means "not provided" (stored as null). */
const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} tối đa ${max} ký tự`)
    .nullish()
    .transform((v) => (v ? v : null));

export const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
export const bloodTypeSchema = z.enum(BLOOD_TYPES);

export const genderSchema = z.enum([Gender.MALE, Gender.FEMALE, Gender.OTHER]);

/**
 * Health insurance (BHYT) number: the 15-character card code (2 letters + 13 digits, e.g.
 * DN4797915456789) or the 10-digit social insurance number printed on newer cards.
 */
export const insuranceNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^([A-Z]{2}\d{13}|\d{10})$/, 'Số thẻ BHYT gồm 15 ký tự (VD: DN4797915456789) hoặc 10 số');

/** A real birth date: not in the future and not before 1900. */
export const birthDateSchema = clinicDateSchema
  .refine((v) => v >= '1900-01-01', 'Ngày sinh không hợp lệ')
  .refine((v) => v <= new Date().toISOString().slice(0, 10), 'Ngày sinh không được ở tương lai');

const emptyToNull = (v: unknown) => (v === '' ? null : v);

/**
 * PUT /users/me/patient-profile: replaces the whole health profile (SYSTEM_DESIGN 5, PatientProfile).
 * Every field may be null or "" (cleared). Doctors see it through their appointments.
 */
export const updatePatientProfileSchema = z.object({
  dateOfBirth: z.preprocess(emptyToNull, birthDateSchema.nullish()).transform((v) => v ?? null),
  gender: z.preprocess(emptyToNull, genderSchema.nullish()).transform((v) => v ?? null),
  address: optionalText(255, 'Địa chỉ'),
  insuranceNumber: z
    .preprocess(emptyToNull, insuranceNumberSchema.nullish())
    .transform((v) => v ?? null),
  bloodType: z.preprocess(emptyToNull, bloodTypeSchema.nullish()).transform((v) => v ?? null),
  allergies: optionalText(500, 'Dị ứng'),
  emergencyContact: optionalText(200, 'Người liên hệ khẩn cấp'),
});
export type UpdatePatientProfileInput = z.input<typeof updatePatientProfileSchema>;
export type UpdatePatientProfile = z.output<typeof updatePatientProfileSchema>;

export const patientProfileSchema = z.object({
  /** "YYYY-MM-DD" */
  dateOfBirth: z.string().nullable(),
  gender: genderSchema.nullable(),
  address: z.string().nullable(),
  insuranceNumber: z.string().nullable(),
  bloodType: bloodTypeSchema.nullable(),
  allergies: z.string().nullable(),
  emergencyContact: z.string().nullable(),
});
export type PatientProfile = z.infer<typeof patientProfileSchema>;

/** Avatars live in a public-read bucket (NEXT_STEPS P1-3): small images only, no SVG. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const avatarMimeTypeSchema = z.enum(AVATAR_MIME_TYPES);

/** POST /users/me/avatar/upload-url */
export const avatarUploadUrlRequestSchema = z.object({
  mimeType: avatarMimeTypeSchema,
  sizeBytes: z.number().int().min(1).max(AVATAR_MAX_BYTES),
});
export type AvatarUploadUrlRequest = z.infer<typeof avatarUploadUrlRequestSchema>;

export const avatarUploadUrlResponseSchema = z.object({
  /** PUT the image here with the same Content-Type. */
  uploadUrl: z.string(),
  fileKey: z.string(),
  expiresAt: z.string(),
});
export type AvatarUploadUrlResponse = z.infer<typeof avatarUploadUrlResponseSchema>;

/** PATCH /users/me/avatar: makes the uploaded object the user's avatar. */
export const setAvatarSchema = z.object({ fileKey: z.string().min(1).max(200) });
export type SetAvatarInput = z.infer<typeof setAvatarSchema>;
