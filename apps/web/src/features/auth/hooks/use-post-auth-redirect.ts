'use client';

import type { AuthUser } from '@medibook/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { ROLE_HOME, safeNextPath } from '../role-home';

/** After sign-in: go to `?next=` when given, otherwise to the role's home. */
export function usePostAuthRedirect(): (user: AuthUser) => void {
  const router = useRouter();
  const params = useSearchParams();
  return useCallback(
    (user: AuthUser) => {
      router.replace(safeNextPath(params.get('next')) ?? ROLE_HOME[user.role]);
    },
    [router, params],
  );
}
