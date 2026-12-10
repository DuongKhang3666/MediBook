'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { useAuth } from '../auth-provider';
import { ROLE_HOME, safeNextPath } from '../role-home';

/** Signed-in users visiting /login or /register are sent to their home page. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const { status, user } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get('next');
  useEffect(() => {
    // Same target as the post-login redirect, so the two navigations never disagree.
    if (status === 'authenticated' && user) {
      router.replace(safeNextPath(next) ?? ROLE_HOME[user.role]);
    }
  }, [status, user, router, next]);
  return <>{children}</>;
}
