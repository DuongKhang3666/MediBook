'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { type ForgotPasswordInput, forgotPasswordSchema } from '@medibook/shared';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { authApi } from '../api/auth-api';
import { FormError } from './form-error';

export function ForgotPasswordForm() {
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordInput>({ resolver: zodResolver(forgotPasswordSchema) });

  const onSubmit = handleSubmit(async ({ email }) => {
    setSubmitError(null);
    try {
      await authApi.forgotPassword(email);
      setSentTo(email);
    } catch (err) {
      setSubmitError(err);
    }
  });

  if (sentTo) {
    return (
      <div role="status" className="space-y-4 text-sm text-slate-700">
        <p>
          Nếu <span className="font-medium">{sentTo}</span> đã đăng ký tài khoản, bạn sẽ nhận được
          email hướng dẫn đặt lại mật khẩu trong vài phút. Liên kết có hiệu lực trong 60 phút.
        </p>
        <p>Không thấy email? Hãy kiểm tra thư mục spam.</p>
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Quay lại đăng nhập
        </Link>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-4">
      <FormError error={submitError} />
      <FormField
        label="Email"
        type="email"
        autoComplete="email"
        error={errors.email?.message}
        {...register('email')}
      />
      <Button type="submit" loading={isSubmitting} className="w-full">
        Gửi liên kết đặt lại mật khẩu
      </Button>
      <p className="text-center text-sm text-slate-600">
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Quay lại đăng nhập
        </Link>
      </p>
    </form>
  );
}
