'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { resetPasswordSchema } from '@medibook/shared';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { authApi } from '../api/auth-api';
import { useLinkToken } from '../hooks/use-link-token';
import { FormError } from './form-error';

/** Shared password rule from @medibook/shared plus a client-side confirmation field. */
const formSchema = resetPasswordSchema
  .pick({ password: true })
  .extend({ confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Mật khẩu nhập lại không khớp',
  });
type FormValues = z.infer<typeof formSchema>;

const COPY = {
  reset: {
    submit: 'Đặt lại mật khẩu',
    done: 'Mật khẩu đã được đặt lại. Vì an toàn, bạn đã được đăng xuất khỏi mọi thiết bị.',
    retryHref: '/forgot-password',
    retryLabel: 'Yêu cầu liên kết mới',
  },
  invite: {
    submit: 'Tạo mật khẩu',
    done: 'Tài khoản bác sĩ đã sẵn sàng. Hãy đăng nhập bằng mật khẩu vừa tạo.',
    retryHref: null,
    retryLabel: 'Liên hệ quản trị viên để được gửi lời mời mới.',
  },
} as const;

/** Used by /reset-password and /accept-invite: both set a password from an email token. */
export function SetPasswordForm({ mode }: { mode: keyof typeof COPY }) {
  const copy = COPY[mode];
  const token = useLinkToken();
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema) });

  if (!token) {
    return <InvalidLink copy={copy} />;
  }

  if (done) {
    return (
      <div role="status" className="space-y-4 text-sm text-slate-700">
        <p>{copy.done}</p>
        <Link
          href="/login"
          className="inline-flex rounded-lg bg-brand-600 px-4 py-2.5 font-medium text-white hover:bg-brand-700"
        >
          Đăng nhập
        </Link>
      </div>
    );
  }

  const onSubmit = handleSubmit(async ({ password }) => {
    setSubmitError(null);
    try {
      const input = { token, password };
      await (mode === 'reset' ? authApi.resetPassword(input) : authApi.acceptInvite(input));
      setDone(true);
    } catch (err) {
      setSubmitError(err);
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-4">
      <FormError error={submitError} />
      <FormField
        label="Mật khẩu mới"
        type="password"
        autoComplete="new-password"
        hint="Tối thiểu 8 ký tự."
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
        {copy.submit}
      </Button>
    </form>
  );
}

function InvalidLink({ copy }: { copy: (typeof COPY)[keyof typeof COPY] }) {
  return (
    <div role="alert" className="space-y-3 text-sm text-slate-700">
      <p>Liên kết không hợp lệ hoặc đã hết hạn.</p>
      {copy.retryHref ? (
        <Link href={copy.retryHref} className="font-medium text-brand-600 hover:underline">
          {copy.retryLabel}
        </Link>
      ) : (
        <p>{copy.retryLabel}</p>
      )}
    </div>
  );
}
