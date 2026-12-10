import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SetPasswordForm } from '@/features/auth/components/set-password-form';

export const metadata: Metadata = { title: 'Kích hoạt tài khoản bác sĩ', referrer: 'no-referrer' };

export default function AcceptInvitePage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold">Kích hoạt tài khoản bác sĩ</h1>
      <p className="mb-6 text-sm text-slate-600">
        Tạo mật khẩu để bắt đầu sử dụng MediBook với vai trò bác sĩ.
      </p>
      <Suspense>
        <SetPasswordForm mode="invite" />
      </Suspense>
    </>
  );
}
