import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SetPasswordForm } from '@/features/auth/components/set-password-form';

// The URL carries a one-time token: never send it to other sites via Referer.
export const metadata: Metadata = { title: 'Đặt lại mật khẩu', referrer: 'no-referrer' };

export default function ResetPasswordPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold">Đặt lại mật khẩu</h1>
      <p className="mb-6 text-sm text-slate-600">Chọn mật khẩu mới cho tài khoản của bạn.</p>
      <Suspense>
        <SetPasswordForm mode="reset" />
      </Suspense>
    </>
  );
}
