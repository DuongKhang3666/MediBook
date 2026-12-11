'use client';

import type { DoctorListQuery } from '@medibook/shared';
import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { clinicToday } from '@/lib/format';
import { describeError } from '@/features/auth/components/form-error';
import { catalogApi, catalogKeys, toSearchParams } from '../api/catalog-api';
import { DoctorCard } from './doctor-card';

const PAGE_SIZE = 12;

/** Filters live in the URL so results are shareable and survive reloads. */
function useFilters(): Partial<DoctorListQuery> & { page: number } {
  const params = useSearchParams();
  const page = Number(params.get('page') ?? '1');
  return {
    specialty: params.get('specialty') ?? undefined,
    q: params.get('q') ?? undefined,
    availableOn: params.get('availableOn') ?? undefined,
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

export function DoctorSearch() {
  const filters = useFilters();
  const router = useRouter();
  const pathname = usePathname();
  const query = { ...filters, pageSize: PAGE_SIZE };

  const specialties = useQuery({
    queryKey: catalogKeys.specialties,
    queryFn: catalogApi.specialties,
    staleTime: 3_600_000,
  });
  const doctors = useQuery({
    queryKey: catalogKeys.doctors(query),
    queryFn: () => catalogApi.doctors(query),
    placeholderData: (prev) => prev,
  });

  const go = (next: Partial<DoctorListQuery>) =>
    router.push(`${pathname}${toSearchParams(next)}`, { scroll: false });

  const [q, setQ] = useState(filters.q ?? '');
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    go({ ...filters, q: q.trim() || undefined, page: undefined });
  };

  const total = doctors.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <form
        role="search"
        onSubmit={onSubmit}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-[1fr_1fr_auto_auto]"
      >
        <label className="space-y-1 text-sm">
          <span className="font-medium text-slate-700">Tên bác sĩ</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Ví dụ: Lan"
            maxLength={100}
            className="block w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium text-slate-700">Chuyên khoa</span>
          <select
            value={filters.specialty ?? ''}
            onChange={(e) =>
              go({ ...filters, specialty: e.target.value || undefined, page: undefined })
            }
            className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          >
            <option value="">Tất cả chuyên khoa</option>
            {specialties.data?.map((s) => (
              <option key={s.id} value={s.slug}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium text-slate-700">Còn trống ngày</span>
          <input
            type="date"
            min={clinicToday()}
            value={filters.availableOn ?? ''}
            onChange={(e) =>
              go({ ...filters, availableOn: e.target.value || undefined, page: undefined })
            }
            className="block w-full rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
        </label>
        <Button type="submit" className="self-end">
          Tìm
        </Button>
      </form>

      <div aria-live="polite" className="text-sm text-slate-600">
        {doctors.isSuccess ? `Tìm thấy ${total} bác sĩ` : null}
      </div>

      {doctors.isPending ? (
        <ul className="grid gap-4 sm:grid-cols-2" aria-busy>
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="h-32 animate-pulse rounded-xl bg-slate-100" />
          ))}
        </ul>
      ) : doctors.isError ? (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
        >
          <p>{describeError(doctors.error)}</p>
          <Button variant="secondary" onClick={() => doctors.refetch()}>
            Thử lại
          </Button>
        </div>
      ) : total === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-600">
          Không có bác sĩ phù hợp. Hãy thử bỏ bớt bộ lọc.
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {doctors.data.data.map((d) => (
            <DoctorCard key={d.id} doctor={d} />
          ))}
        </ul>
      )}

      {pages > 1 ? (
        <nav aria-label="Phân trang" className="flex items-center justify-center gap-3 text-sm">
          <Button
            variant="secondary"
            disabled={filters.page <= 1}
            onClick={() => go({ ...filters, page: filters.page - 1 })}
          >
            Trang trước
          </Button>
          <span>
            Trang {filters.page}/{pages}
          </span>
          <Button
            variant="secondary"
            disabled={filters.page >= pages}
            onClick={() => go({ ...filters, page: filters.page + 1 })}
          >
            Trang sau
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
