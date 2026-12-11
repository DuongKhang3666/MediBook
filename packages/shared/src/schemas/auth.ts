import { z } from 'zod';
import { Role } from '../enums';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Email không hợp lệ').max(254, 'Email quá dài'));

/** SYSTEM_DESIGN 14: at least 8 characters. Upper bound keeps argon2 input bounded. */
export const passwordSchema = z
  .string()
  .min(8, 'Mật khẩu phải có ít nhất 8 ký tự')
  .max(128, 'Mật khẩu tối đa 128 ký tự');

/** Vietnamese mobile number, e.g. 0912345678 or +84912345678. */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^(\+84|0)\d{9,10}$/, 'Số điện thoại không hợp lệ');

export const fullNameSchema = z
  .string()
  .trim()
  .min(2, 'Họ tên phải có ít nhất 2 ký tự')
  .max(100, 'Họ tên tối đa 100 ký tự');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  fullName: fullNameSchema,
  phone: phoneSchema.optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  // Do not enforce password rules at login: only check that something was typed.
  password: z.string().min(1, 'Vui lòng nhập mật khẩu').max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const googleLoginSchema = z.object({
  idToken: z.string().min(1).max(4096),
});
export type GoogleLoginInput = z.infer<typeof googleLoginSchema>;

export const roleSchema = z.enum([Role.PATIENT, Role.DOCTOR, Role.ADMIN]);

/** Public view of a user returned by `/auth/*` and `/users/me`. */
export const authUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  role: roleSchema,
  phone: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  emailVerified: z.boolean(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authResponseSchema = z.object({
  accessToken: z.string(),
  /** Access token lifetime in seconds. */
  expiresIn: z.number().int(),
  user: authUserSchema,
});
export type AuthResponse = z.infer<typeof authResponseSchema>;

export const updateMeSchema = z
  .object({
    fullName: fullNameSchema,
    // null or "" (an emptied form field) removes the number.
    phone: z.preprocess((v) => (v === '' ? null : v), phoneSchema.nullable()),
  })
  .partial();
export type UpdateMeInput = z.infer<typeof updateMeSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Vui lòng nhập mật khẩu hiện tại').max(128),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    path: ['newPassword'],
    message: 'Mật khẩu mới phải khác mật khẩu hiện tại',
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** One-time email token (verify, reset, invite): 32 random bytes, base64url. */
export const emailTokenSchema = z
  .string()
  .trim()
  .regex(/^[\w-]{20,128}$/, 'Liên kết không hợp lệ');

export const verifyEmailSchema = z.object({ token: emailTokenSchema });
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: emailTokenSchema,
  password: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** Invited doctor sets the first password (SYSTEM_DESIGN 10.4). */
export const acceptInviteSchema = resetPasswordSchema;
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;
