import {
  AVATAR_MAX_BYTES,
  AVATAR_MIME_TYPES,
  type AuthUser,
  type AvatarUploadUrlResponse,
  type ChangePasswordInput,
  type PatientProfile,
  type UpdateMeInput,
  type UpdatePatientProfile,
} from '@medibook/shared';
import { apiFetch } from '@/lib/api-client';

type AvatarMime = (typeof AVATAR_MIME_TYPES)[number];

export class AvatarFileError extends Error {}

/** Client-side check mirroring the API (the server re-checks the stored object). */
export function validateAvatarFile(file: File): AvatarMime {
  if (!(AVATAR_MIME_TYPES as readonly string[]).includes(file.type)) {
    throw new AvatarFileError('Chỉ nhận ảnh JPG, PNG hoặc WebP.');
  }
  if (file.size > AVATAR_MAX_BYTES) throw new AvatarFileError('Ảnh vượt quá 2MB.');
  if (file.size === 0) throw new AvatarFileError('Tệp rỗng.');
  return file.type as AvatarMime;
}

export const accountApi = {
  updateMe: (input: UpdateMeInput) =>
    apiFetch<AuthUser>('/users/me', { method: 'PATCH', body: input }),
  changePassword: (input: ChangePasswordInput) =>
    apiFetch<void>('/users/me/password', { method: 'PATCH', body: input }),

  patientProfile: () => apiFetch<PatientProfile>('/users/me/patient-profile'),
  updatePatientProfile: (input: UpdatePatientProfile) =>
    apiFetch<PatientProfile>('/users/me/patient-profile', { method: 'PUT', body: input }),

  /** Presigned PUT straight to the avatar bucket, then the API checks it and saves the URL. */
  uploadAvatar: async (file: File): Promise<AuthUser> => {
    const mimeType = validateAvatarFile(file);
    const signed = await apiFetch<AvatarUploadUrlResponse>('/users/me/avatar/upload-url', {
      method: 'POST',
      body: { mimeType, sizeBytes: file.size },
    });
    const put = await fetch(signed.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      body: file,
    });
    if (!put.ok) throw new AvatarFileError('Không tải được ảnh lên. Vui lòng thử lại.');
    return apiFetch<AuthUser>('/users/me/avatar', {
      method: 'PATCH',
      body: { fileKey: signed.fileKey },
    });
  },
  removeAvatar: () => apiFetch<AuthUser>('/users/me/avatar', { method: 'DELETE' }),
};

export const accountKeys = {
  patientProfile: ['account', 'patient-profile'] as const,
};
