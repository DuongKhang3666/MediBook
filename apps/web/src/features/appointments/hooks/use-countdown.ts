'use client';

import { useEffect, useState } from 'react';
import { serverNow } from '@/lib/server-clock';

/** Milliseconds left until `deadlineIso` on the server's clock; 0 once passed. Ticks every second. */
export function useCountdown(deadlineIso: string | null): number {
  const deadline = deadlineIso ? Date.parse(deadlineIso) : NaN;
  const compute = () => (Number.isNaN(deadline) ? 0 : Math.max(0, deadline - serverNow()));
  const [left, setLeft] = useState(compute);

  useEffect(() => {
    setLeft(compute());
    if (Number.isNaN(deadline)) return;
    const id = setInterval(() => {
      const next = compute();
      setLeft(next);
      if (next === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- compute only depends on deadline
  }, [deadline]);

  return left;
}

export function formatCountdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
