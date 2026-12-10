import type { Metadata } from 'next';
import { Suspense } from 'react';
import { GuestOnly } from '@/features/auth/components/guest-only';
import { LoginForm } from '@/features/auth/components/login-form';

export const metadata: Metadata = { title: 'Đăng nhập' };

export default function LoginPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold">Đăng nhập</h1>
      <p className="mb-6 text-sm text-slate-600">Chào mừng bạn quay lại MediBook.</p>
      <Suspense>
        <GuestOnly>
          <LoginForm />
        </GuestOnly>
      </Suspense>
    </>
  );
}
