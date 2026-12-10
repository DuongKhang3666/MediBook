import type { Metadata } from 'next';
import { Suspense } from 'react';
import { GuestOnly } from '@/features/auth/components/guest-only';
import { RegisterForm } from '@/features/auth/components/register-form';

export const metadata: Metadata = { title: 'Đăng ký' };

export default function RegisterPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold">Tạo tài khoản</h1>
      <p className="mb-6 text-sm text-slate-600">Đăng ký để đặt lịch khám trực tuyến.</p>
      <Suspense>
        <GuestOnly>
          <RegisterForm />
        </GuestOnly>
      </Suspense>
    </>
  );
}
