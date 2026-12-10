import {
  authResponseSchema,
  googleLoginSchema,
  loginSchema,
  registerSchema,
} from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export class RegisterDto extends createZodDto(registerSchema) {}
export class LoginDto extends createZodDto(loginSchema) {}
export class GoogleLoginDto extends createZodDto(googleLoginSchema) {}
export class AuthResponseEnvelopeDto extends createZodDto(z.object({ data: authResponseSchema })) {}
