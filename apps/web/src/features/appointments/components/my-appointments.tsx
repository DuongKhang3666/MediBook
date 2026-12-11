'use client';

import type { Appointment } from '@medibook/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';
import { formatDateTime, formatVnd } from '@/lib/format';
import { appointmentKeys, appointmentsApi } from '../api/appointments-api';
import { AppointmentActions } from './appointment-actions';
import { StatusBadge } from './status-badge';

const TABS = [
  { scope: 'upcoming', label: 'Sắp tới' },
  { scope: 'past', label: 'Đã qua' },
] as const;
const PAGE_SIZE = 10;

export function MyAppointments() {
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const [page, setPage] = useState(1);
  const query = { scope, page, pageSize: PAGE_SIZE };
  const list = useQuery({
    queryKey: appointmentKeys.mine(query),
    queryFn: () => appointmentsApi.mine(query),
    placeholderData: (prev) => prev,
  });
  const total = list.data?.meta.total ?? 0;

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Lọc lịch hẹn" className="flex gap-2">
        {TABS.map((t) => (
          <button
            key={t.scope}
            role="tab"
            type="button"
            aria-selected={scope === t.scope}
            onClick={() => {
              setScope(t.scope);
              setPage(1);
            }}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${
              scope === t.scope
                ? 'bg-brand-600 text-white'
                : 'bg-white text-slate-700 ring-1 ring-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {list.isPending ? (
        <div className="h-40 animate-pulse rounded-xl bg-slate-100" />
      ) : list.isError ? (
        <p role="alert" className="text-sm text-red-600">
          {describeError(list.error)}
        </p>
      ) : total === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">
          <p>{scope === 'upcoming' ? 'Bạn chưa có lịch hẹn sắp tới.' : 'Chưa có lịch hẹn nào.'}</p>
          <Link href="/doctors" className="font-medium text-brand-600 hover:underline">
            Đặt lịch khám
          </Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {list.data.data.map((a) => (
            <AppointmentRow key={a.id} appt={a} />
          ))}
        </ul>
      )}

      {total > page * PAGE_SIZE || page > 1 ? (
        <nav aria-label="Phân trang" className="flex justify-center gap-3">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Trang trước
          </Button>
          <Button
            variant="secondary"
            disabled={total <= page * PAGE_SIZE}
            onClick={() => setPage(page + 1)}
          >
            Trang sau
          </Button>
        </nav>
      ) : null}
    </div>
  );
}

function AppointmentRow({ appt }: { appt: Appointment }) {
  return (
    <li className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <Link
        href={
          appt.status === 'PENDING_PAYMENT'
            ? `/me/booking/${appt.id}`
            : `/me/appointments/${appt.id}`
        }
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <div className="space-y-0.5">
          <p className="font-medium">
            {appt.doctor.title} {appt.doctor.fullName}
          </p>
          <p className="text-sm text-slate-600">
            {appt.doctor.specialtyName} · {formatDateTime(appt.startAt)}
          </p>
          <p className="text-xs text-slate-500">
            Mã <span className="font-mono">{appt.code}</span> · {formatVnd(appt.priceAtBooking)}
          </p>
        </div>
        <StatusBadge status={appt.status} />
      </Link>
      {appt.doctorNotes ? (
        <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          <span className="font-medium">Ghi chú của bác sĩ:</span> {appt.doctorNotes}
        </p>
      ) : null}
      <AppointmentActions appt={appt} />
    </li>
  );
}
