import {
  type CreateRecordInput,
  type DownloadUrlResponse,
  type MedicalRecord,
  RECORD_MAX_BYTES,
  RECORD_MIME_TYPES,
  type RecordUploadUrlResponse,
} from '@medibook/shared';
import { apiFetch } from '@/lib/api-client';

type RecordMime = (typeof RECORD_MIME_TYPES)[number];

export class RecordFileError extends Error {}

/** Client-side check mirroring the API (the server re-checks the stored object). */
export function validateRecordFile(file: File): RecordMime {
  if (!(RECORD_MIME_TYPES as readonly string[]).includes(file.type)) {
    throw new RecordFileError('Chỉ nhận tệp PDF, JPG hoặc PNG.');
  }
  if (file.size > RECORD_MAX_BYTES) throw new RecordFileError('Tệp vượt quá 10MB.');
  if (file.size === 0) throw new RecordFileError('Tệp rỗng.');
  return file.type as RecordMime;
}

/** Presigned PUT straight to the private bucket, then metadata (SYSTEM_DESIGN 11). */
async function upload(
  file: File,
  title: string,
  urls: { uploadUrl: string; create: string },
  extra: Partial<CreateRecordInput> = {},
): Promise<MedicalRecord> {
  const mimeType = validateRecordFile(file);
  const signed = await apiFetch<RecordUploadUrlResponse>(urls.uploadUrl, {
    method: 'POST',
    body: { mimeType, sizeBytes: file.size },
  });
  const put = await fetch(signed.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: file,
  });
  if (!put.ok) throw new RecordFileError('Không tải được tệp lên kho lưu trữ. Vui lòng thử lại.');
  return apiFetch<MedicalRecord>(urls.create, {
    method: 'POST',
    body: { fileKey: signed.fileKey, title, ...extra },
  });
}

export const recordsApi = {
  mine: () => apiFetch<MedicalRecord[]>('/records'),
  uploadMine: (file: File, title: string, appointmentId?: string) =>
    upload(
      file,
      title,
      { uploadUrl: '/records/upload-url', create: '/records' },
      appointmentId ? { appointmentId } : {},
    ),
  mineDownload: (id: string) =>
    apiFetch<DownloadUrlResponse>(`/records/${encodeURIComponent(id)}/download-url`),
  remove: (id: string) =>
    apiFetch<void>(`/records/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  ofPatient: (patientId: string) =>
    apiFetch<MedicalRecord[]>(`/doctor/patients/${encodeURIComponent(patientId)}/records`),
  doctorDownload: (id: string) =>
    apiFetch<DownloadUrlResponse>(`/doctor/records/${encodeURIComponent(id)}/download-url`),
  attachToAppointment: (appointmentId: string, file: File, title: string) => {
    const base = `/doctor/appointments/${encodeURIComponent(appointmentId)}/records`;
    return upload(file, title, { uploadUrl: `${base}/upload-url`, create: base });
  },
};

export const recordKeys = {
  mine: ['records', 'me'] as const,
  ofPatient: (patientId: string) => ['records', 'patient', patientId] as const,
};
