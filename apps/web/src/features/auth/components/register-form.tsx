'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerSchema } from '@medibook/shared';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { useAuth } from '../auth-provider';
import { usePostAuthRedirect } from '../hooks/use-post-auth-redirect';
import { FormError } from './form-error';
import { GoogleSignIn } from './google-sign-in';

/** Shared schema plus a UI-only confirmation field. */
const registerFormSchema = registerSchema
  .extend({ confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Mật khẩu nhập lại không khớp',
  });
type RegisterFormValues = z.input<typeof registerFormSchema>;
type RegisterFormOutput = z.output<typeof registerFormSchema>;

export function RegisterForm() {
  const { register: registerAccount } = useAuth();
  const redirect = usePostAuthRedirect();
  const [submitError, setSubmitError] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues, unknown, RegisterFormOutput>({
    resolver: zodResolver(registerFormSchema),
  });

  const onSubmit = handleSubmit(async ({ confirmPassword: _confirm, ...values }) => {
    setSubmitError(null);
    try {
      redirect(await registerAccount(values));
    } catch (err) {
      setSubmitError(err);
    }
  });

  return (
    <div className="space-y-6">
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        <FormError error={submitError} />
        <FormField
          label="Họ và tên"
          autoComplete="name"
          error={errors.fullName?.message}
          {...register('fullName')}
        />
        <FormField
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <FormField
          label="Số điện thoại (không bắt buộc)"
          type="tel"
          autoComplete="tel"
          error={errors.phone?.message}
          {...register('phone', { setValueAs: (v: string) => (v.trim() === '' ? undefined : v) })}
        />
        <FormField
          label="Mật khẩu"
          type="password"
          autoComplete="new-password"
          hint="Tối thiểu 8 ký tự"
          error={errors.password?.message}
          {...register('password')}
        />
        <FormField
          label="Nhập lại mật khẩu"
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />
        <Button type="submit" loading={isSubmitting} className="w-full">
          Tạo tài khoản
        </Button>
      </form>
      <GoogleSignIn />
      <p className="text-center text-sm text-slate-600">
        Đã có tài khoản?{' '}
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Đăng nhập
        </Link>
      </p>
    </div>
  );
}
