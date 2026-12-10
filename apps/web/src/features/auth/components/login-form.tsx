'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { type LoginInput, loginSchema } from '@medibook/shared';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { useAuth } from '../auth-provider';
import { usePostAuthRedirect } from '../hooks/use-post-auth-redirect';
import { FormError } from './form-error';
import { GoogleSignIn } from './google-sign-in';

export function LoginForm() {
  const { login } = useAuth();
  const redirect = usePostAuthRedirect();
  const [submitError, setSubmitError] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      redirect(await login(values));
    } catch (err) {
      setSubmitError(err);
    }
  });

  return (
    <div className="space-y-6">
      <form noValidate onSubmit={onSubmit} className="space-y-4">
        <FormError error={submitError} />
        <FormField
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...register('email')}
        />
        <FormField
          label="Mật khẩu"
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register('password')}
        />
        <div className="-mt-2 text-right text-sm">
          <Link href="/forgot-password" className="text-brand-600 hover:underline">
            Quên mật khẩu?
          </Link>
        </div>
        <Button type="submit" loading={isSubmitting} className="w-full">
          Đăng nhập
        </Button>
      </form>
      <GoogleSignIn />
      <p className="text-center text-sm text-slate-600">
        Chưa có tài khoản?{' '}
        <Link href="/register" className="font-medium text-brand-600 hover:underline">
          Đăng ký
        </Link>
      </p>
    </div>
  );
}
