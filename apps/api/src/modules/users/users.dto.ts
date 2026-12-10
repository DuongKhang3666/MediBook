import { authUserSchema, changePasswordSchema, updateMeSchema } from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class UpdateMeDto extends createZodDto(updateMeSchema) {}
export class ChangePasswordDto extends createZodDto(changePasswordSchema) {}
export class AuthUserEnvelopeDto extends createZodDto(z.object({ data: authUserSchema })) {}
