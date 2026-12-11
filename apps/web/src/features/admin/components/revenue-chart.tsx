'use client';

import type { RevenuePoint } from '@medibook/shared';
import { useState } from 'react';
import { formatVnd } from '@/lib/format';

const H = 160;

function shortVnd(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)} tỷ`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} tr`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

function label(period: string): string {
  const [y, m, d] = period.split('-');
  return d ? `${d}/${m}` : `${m}/${y}`;
}

/** Revenue bars with a hover/focus readout; a visually hidden table carries the data for screen readers. */
export function RevenueChart({ points }: { points: RevenuePoint[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...points.map((p) => p.revenue));
  const shown = active !== null ? points[active] : undefined;
  const step = Math.max(1, Math.ceil(points.length / 10));

  return (
    <figure className="space-y-2">
      <div className="flex h-6 items-baseline justify-between text-sm">
        <span className="text-slate-500">Cao nhất: {formatVnd(max === 1 ? 0 : max)}</span>
        {shown ? (
          <span aria-hidden className="font-medium">
            {label(shown.period)}: {formatVnd(shown.revenue)} · {shown.appointments} lịch
          </span>
        ) : null}
      </div>
      <div
        aria-hidden
        className="flex items-end gap-px border-b border-slate-200"
        style={{ height: H }}
        onMouseLeave={() => setActive(null)}
      >
        {points.map((p, i) => (
          <div
            key={p.period}
            className="flex h-full flex-1 items-end"
            onMouseEnter={() => setActive(i)}
          >
            <div
              className={`w-full rounded-t ${active === i ? 'bg-brand-700' : 'bg-brand-500'}`}
              style={{ height: `${Math.max(p.revenue > 0 ? 2 : 0, (p.revenue / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden className="flex gap-px text-[10px] text-slate-500">
        {points.map((p, i) => (
          <span key={p.period} className="flex-1 text-center">
            {i % step === 0 ? label(p.period) : ''}
          </span>
        ))}
      </div>
      <figcaption className="text-xs text-slate-500">
        Doanh thu thực nhận (đã trừ hoàn tiền), tổng{' '}
        {shortVnd(points.reduce((s, p) => s + p.revenue, 0))}.
      </figcaption>
      <table className="sr-only">
        <caption>Doanh thu theo kỳ</caption>
        <thead>
          <tr>
            <th scope="col">Kỳ</th>
            <th scope="col">Doanh thu</th>
            <th scope="col">Số lịch khám</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.period}>
              <td>{p.period}</td>
              <td>{formatVnd(p.revenue)}</td>
              <td>{p.appointments}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
