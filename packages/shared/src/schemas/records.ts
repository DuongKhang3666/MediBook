import { z } from 'zod';

/** SYSTEM_DESIGN 11: private bucket, presigned PUT/GET, max 10 MB. */
export const RECORD_MAX_BYTES = 10 * 1024 * 1024;
export const RECORD_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const recordMimeTypeSchema = z.enum(RECORD_MIME_TYPES);

/** POST /records/upload-url (patient) and POST /doctor/appointments/:id/records/upload-url. */
export const recordUploadUrlRequestSchema = z.object({
  mimeType: recordMimeTypeSchema,
  sizeBytes: z.number().int().min(1).max(RECORD_MAX_BYTES),
});
export type RecordUploadUrlRequest = z.infer<typeof recordUploadUrlRequestSchema>;

export const recordUploadUrlResponseSchema = z.object({
  /** PUT the file here with the same Content-Type. */
  uploadUrl: z.string(),
  fileKey: z.string(),
  expiresAt: z.string(),
});
export type RecordUploadUrlResponse = z.infer<typeof recordUploadUrlResponseSchema>;

/** POST /records and POST /doctor/appointments/:id/records: saves metadata after the PUT. */
export const createRecordSchema = z.object({
  fileKey: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(200),
  /** Patient only: link the file to one of their own appointments. */
  appointmentId: z.string().min(1).max(40).optional(),
});
export type CreateRecordInput = z.infer<typeof createRecordSchema>;

export const medicalRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int(),
  appointmentId: z.string().nullable(),
  uploadedBy: z.enum(['PATIENT', 'DOCTOR']),
  createdAt: z.string(),
});
export type MedicalRecord = z.infer<typeof medicalRecordSchema>;

export const downloadUrlResponseSchema = z.object({
  url: z.string(),
  expiresAt: z.string(),
});
export type DownloadUrlResponse = z.infer<typeof downloadUrlResponseSchema>;
