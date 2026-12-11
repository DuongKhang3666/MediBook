'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { type AuthUser, changePasswordSchema } from '@medibook/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { useAuth } from '@/features/auth/auth-provider';
import { FormError } from '@/features/auth/components/form-error';
import { accountApi } from '../api';
import { SavedNotice } from './account-section';

/** Shared rule plus a UI-only confirmation field. */
const formSchema = changePasswordSchema
  .extend({ confirmPassword: z.string() })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Mật khẩu nhập lại không khớp',
  });
type FormValues = z.infer<typeof formSchema>;

/**
 * The API ends every session when the password changes (tokenVersion + refresh tokens), this
 * tab included. We sign straight back in with the new password so the user stays here; if that
 * fails they land on /login.
 */
export function ChangePasswordForm({ user }: { user: AuthUser }) {
  const { login, logout } = useAuth();
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema) });

  const onSubmit = handleSubmit(async ({ currentPassword, newPassword }) => {
    setSubmitError(null);
    setSaved(null);
    try {
      await accountApi.changePassword({ currentPassword, newPassword });
    } catch (err) {
      setSubmitError(err);
      return;
    }
    try {
      await login({ email: user.email, password: newPassword });
      reset();
      setSaved('Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.');
    } catch {
      await logout().catch(() => undefined);
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-4">
      <FormError error={submitError} />
      <FormField
        label="Mật khẩu hiện tại"
        type="password"
        autoComplete="current-password"
        hint="Tài khoản tạo bằng Google chưa có mật khẩu: dùng “Quên mật khẩu” để đặt."
        error={errors.currentPassword?.message}
        {...register('currentPassword')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Mật khẩu mới"
          type="password"
          autoComplete="new-password"
          hint="Tối thiểu 8 ký tự."
          error={errors.newPassword?.message}
          {...register('newPassword')}
        />
        <FormField
          label="Nhập lại mật khẩu mới"
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />
      </div>
      <div className="flex items-center gap-4">
        <Button type="submit" loading={isSubmitting}>
          Đổi mật khẩu
        </Button>
        <SavedNotice message={saved} />
      </div>
    </form>
  );
}
