'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

/**
 * Reads `?token=` from an email link once, then strips it from the address bar so it does
 * not linger in history or leak through Referer (pages also set `referrer: no-referrer`).
 */
export function useLinkToken(): string | null {
  const params = useSearchParams();
  const [token] = useState(() => params.get('token'));
  useEffect(() => {
    if (token && window.location.search) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [token]);
  return token;
}
