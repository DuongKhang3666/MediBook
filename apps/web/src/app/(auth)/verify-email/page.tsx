import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VerifyEmailStatus } from '@/features/auth/components/verify-email-status';

export const metadata: Metadata = { title: 'Xác thực email', referrer: 'no-referrer' };

export default function VerifyEmailPage() {
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold">Xác thực email</h1>
      <Suspense>
        <VerifyEmailStatus />
      </Suspense>
    </>
  );
}
