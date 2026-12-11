import {
  authUserSchema,
  avatarUploadUrlRequestSchema,
  avatarUploadUrlResponseSchema,
  changePasswordSchema,
  patientProfileSchema,
  setAvatarSchema,
  updateMeSchema,
  updatePatientProfileSchema,
} from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class UpdateMeDto extends createZodDto(updateMeSchema) {}
export class ChangePasswordDto extends createZodDto(changePasswordSchema) {}
export class AuthUserEnvelopeDto extends createZodDto(z.object({ data: authUserSchema })) {}
export class UpdatePatientProfileDto extends createZodDto(updatePatientProfileSchema) {}
export class PatientProfileEnvelopeDto extends createZodDto(
  z.object({ data: patientProfileSchema }),
) {}
export class AvatarUploadUrlRequestDto extends createZodDto(avatarUploadUrlRequestSchema) {}
export class AvatarUploadUrlEnvelopeDto extends createZodDto(
  z.object({ data: avatarUploadUrlResponseSchema }),
) {}
export class SetAvatarDto extends createZodDto(setAvatarSchema) {}
