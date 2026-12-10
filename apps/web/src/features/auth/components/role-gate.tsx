'use client';

import type { Role } from '@medibook/shared';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { useAuth } from '../auth-provider';
import { ROLE_HOME } from '../role-home';

/**
 * UX-only guard (SYSTEM_DESIGN 10.4): the API enforces permissions.
 * Anonymous users are sent to /login?next=…; other roles see a 403 notice.
 */
export function RoleGate({ roles, children }: { roles: readonly Role[]; children: ReactNode }) {
  const { status, user, signedOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace(signedOut ? '/login' : `/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, signedOut, router, pathname]);

  if (status !== 'authenticated' || !user) {
    return (
      <div aria-busy="true" aria-live="polite" className="mx-auto max-w-5xl space-y-4 px-6 py-10">
        <span className="sr-only">Đang tải…</span>
        <div className="h-8 w-48 animate-pulse rounded bg-slate-200" />
        <div className="h-32 animate-pulse rounded-xl bg-slate-200" />
      </div>
    );
  }

  if (!roles.includes(user.role)) {
    return (
      <div className="mx-auto max-w-md px-6 py-20 text-center">
        <h1 className="text-xl font-semibold">Bạn không có quyền truy cập trang này</h1>
        <p className="mt-2 text-slate-600">Trang này dành cho vai trò khác.</p>
        <Link
          href={ROLE_HOME[user.role]}
          className="mt-6 inline-flex rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          Về trang của tôi
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}
