'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';

export const inputClass =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100';

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {children}
    </div>
  );
}

export function Filter({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="space-y-1 text-sm">
      <span className="block font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

/** Loading / error / empty states around a table. */
export function QueryState({
  pending,
  error,
  empty,
  children,
}: {
  pending: boolean;
  error: unknown;
  empty: boolean;
  children: ReactNode;
}) {
  if (pending) return <div className="h-40 animate-pulse rounded-xl bg-slate-100" />;
  if (error)
    return (
      <p role="alert" className="text-sm text-red-600">
        {describeError(error)}
      </p>
    );
  if (empty)
    return (
      <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">
        Không có dữ liệu.
      </p>
    );
  return <>{children}</>;
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase text-slate-500">
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Phân trang" className="flex items-center justify-center gap-3 text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Trang trước
      </Button>
      <span>
        Trang {page}/{pages}
      </span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Trang sau
      </Button>
    </nav>
  );
}
