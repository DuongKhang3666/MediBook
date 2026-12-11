'use client';

import {
  type AppointmentStatus,
  type DoctorAppointmentsQuery,
  type StaffAppointment,
} from '@medibook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TextareaField } from '@/components/ui/textarea-field';
import { StatusBadge } from '@/features/appointments/components/status-badge';
import { describeError, FormError } from '@/features/auth/components/form-error';
import { clinicToday, formatClinicDate, formatTime } from '@/lib/format';
import { doctorAppointmentKeys, doctorAppointmentsApi } from '../api';
import { PatientRecordsPanel } from './patient-records-panel';

const STATUS_FILTERS: { value: AppointmentStatus | ''; label: string }[] = [
  { value: '', label: 'Tất cả' },
  { value: 'CONFIRMED', label: 'Chờ khám' },
  { value: 'CHECKED_IN', label: 'Đã check-in' },
  { value: 'COMPLETED', label: 'Đã khám' },
  { value: 'NO_SHOW', label: 'Không đến' },
  { value: 'CANCELLED', label: 'Đã huỷ' },
];

function ageOf(dateOfBirth: string | null): string | null {
  if (!dateOfBirth) return null;
  const born = new Date(`${dateOfBirth}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - born.getUTCFullYear();
  const m = now.getUTCMonth() - born.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < born.getUTCDate())) age--;
  return `${age} tuổi`;
}

const GENDER: Record<string, string> = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác' };

/** The doctor's appointments for one clinic day, with the visit actions (SYSTEM_DESIGN 2.2). */
export function DoctorDay({ title }: { title: string }) {
  const [date, setDate] = useState(clinicToday());
  const [status, setStatus] = useState<AppointmentStatus | ''>('');
  const query: Partial<DoctorAppointmentsQuery> = {
    date,
    ...(status ? { status } : {}),
    pageSize: 100,
  };
  const list = useQuery({
    queryKey: doctorAppointmentKeys.list(query),
    queryFn: () => doctorAppointmentsApi.list(query),
    placeholderData: (prev) => prev,
    refetchInterval: 60_000,
  });
  const items = list.data?.data ?? [];
  const waiting = items.filter((a) => a.status === 'CONFIRMED').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-sm text-slate-600">
            {formatClinicDate(date)}
            {list.data ? ` · ${items.length} lịch hẹn, ${waiting} chờ khám` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm">
            <span className="block font-medium text-slate-700">Ngày</span>
            <input
              type="date"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="block font-medium text-slate-700">Trạng thái</span>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as AppointmentStatus | '')}
              className="rounded-lg border border-slate-300 px-3 py-2"
            >
              {STATUS_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          {date !== clinicToday() ? (
            <Button variant="secondary" onClick={() => setDate(clinicToday())}>
              Hôm nay
            </Button>
          ) : null}
        </div>
      </div>

      {list.isPending ? (
        <div className="h-40 animate-pulse rounded-xl bg-slate-100" />
      ) : list.isError ? (
        <p role="alert" className="text-sm text-red-600">
          {describeError(list.error)}
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-600">
          Không có lịch hẹn nào trong ngày này.
        </p>
      ) : (
        <ol className="space-y-3">
          {items.map((a) => (
            <AppointmentCard key={a.id} appt={a} />
          ))}
        </ol>
      )}
    </div>
  );
}

function AppointmentCard({ appt }: { appt: StaffAppointment }) {
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<'complete' | 'records' | null>(null);
  const [notes, setNotes] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: doctorAppointmentKeys.all });
  const act = useMutation({
    mutationFn: (kind: 'check-in' | 'no-show' | 'complete') =>
      kind === 'check-in'
        ? doctorAppointmentsApi.checkIn(appt.id)
        : kind === 'no-show'
          ? doctorAppointmentsApi.noShow(appt.id)
          : doctorAppointmentsApi.complete(appt.id, notes.trim() ? { notes } : {}),
    onSuccess: async () => {
      setDialog(null);
      await refresh();
    },
  });
  const p = appt.patient;
  const started = Date.now() >= new Date(appt.startAt).getTime();
  const details = [ageOf(p.dateOfBirth), p.gender ? GENDER[p.gender] : null, p.phone].filter(
    Boolean,
  );

  return (
    <li className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex gap-4">
          <p className="w-14 shrink-0 text-lg font-semibold tabular-nums text-brand-700">
            {formatTime(appt.startAt)}
          </p>
          <div className="space-y-0.5">
            <p className="font-medium">{p.fullName}</p>
            {details.length ? (
              <p className="text-sm text-slate-600">{details.join(' · ')}</p>
            ) : null}
            {appt.reason ? (
              <p className="text-sm text-slate-700">
                <span className="text-slate-500">Lý do khám:</span> {appt.reason}
              </p>
            ) : null}
            {p.allergies ? (
              <p className="text-sm text-red-700">
                <span className="font-medium">Dị ứng:</span> {p.allergies}
              </p>
            ) : null}
            <p className="text-xs text-slate-500">
              Mã <span className="font-mono">{appt.code}</span>
            </p>
          </div>
        </div>
        <StatusBadge status={appt.status} />
      </div>

      {appt.doctorNotes ? (
        <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          <span className="font-medium">Ghi chú:</span> {appt.doctorNotes}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
        {appt.status === 'CONFIRMED' ? (
          <>
            <Button
              loading={act.isPending && act.variables === 'check-in'}
              onClick={() => act.mutate('check-in')}
            >
              Check-in
            </Button>
            {started ? (
              <Button
                variant="secondary"
                loading={act.isPending && act.variables === 'no-show'}
                onClick={() => {
                  if (window.confirm(`Đánh dấu ${p.fullName} không đến khám?`))
                    act.mutate('no-show');
                }}
              >
                Không đến
              </Button>
            ) : null}
          </>
        ) : null}
        {appt.status === 'CHECKED_IN' ? (
          <Button onClick={() => setDialog('complete')}>Kết thúc khám</Button>
        ) : null}
        {['CONFIRMED', 'CHECKED_IN', 'COMPLETED'].includes(appt.status) ? (
          <Button variant="secondary" onClick={() => setDialog('records')}>
            Hồ sơ bệnh nhân
          </Button>
        ) : null}
      </div>
      {dialog === null ? <FormError error={act.error} /> : null}

      <Dialog open={dialog === 'complete'} onClose={() => setDialog(null)} title="Kết thúc khám">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            act.mutate('complete');
          }}
        >
          <TextareaField
            label="Ghi chú khám (bệnh nhân sẽ thấy)"
            rows={5}
            maxLength={5000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <FormError error={act.error} />
          <div className="flex justify-end">
            <Button type="submit" loading={act.isPending}>
              Hoàn tất
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog
        open={dialog === 'records'}
        onClose={() => setDialog(null)}
        title={`Hồ sơ của ${p.fullName}`}
      >
        <PatientRecordsPanel appt={appt} />
      </Dialog>
    </li>
  );
}
