'use client';

import { type AppointmentStatus, type StaffAppointment } from '@medibook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TextareaField } from '@/components/ui/textarea-field';
import { StatusBadge } from '@/features/appointments/components/status-badge';
import { FormError } from '@/features/auth/components/form-error';
import { formatDateTime, formatVnd } from '@/lib/format';
import { adminApi } from '../api';
import { Filter, inputClass, PageHeader, Pager, QueryState, Table } from './ui';

const STATUSES: { value: AppointmentStatus | ''; label: string }[] = [
  { value: '', label: 'Tất cả' },
  { value: 'PENDING_PAYMENT', label: 'Chờ thanh toán' },
  { value: 'CONFIRMED', label: 'Đã xác nhận' },
  { value: 'CHECKED_IN', label: 'Đã check-in' },
  { value: 'COMPLETED', label: 'Đã khám' },
  { value: 'CANCELLED', label: 'Đã huỷ' },
  { value: 'NO_SHOW', label: 'Không đến' },
  { value: 'EXPIRED', label: 'Hết hạn' },
];
const PAGE_SIZE = 20;

export function AppointmentsTable() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<AppointmentStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [cancelling, setCancelling] = useState<StaffAppointment | null>(null);
  const query = {
    q: q || undefined,
    status: status || undefined,
    from: from || undefined,
    to: to || undefined,
    page,
    pageSize: PAGE_SIZE,
  };
  const list = useQuery({
    queryKey: ['admin', 'appointments', query],
    queryFn: () => adminApi.appointments(query),
    placeholderData: (prev) => prev,
  });
  const reset = () => setPage(1);

  return (
    <div className="space-y-6">
      <PageHeader title="Lịch hẹn">
        <div className="flex flex-wrap gap-3">
          <Filter label="Mã hoặc bệnh nhân">
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                reset();
              }}
              className={inputClass}
            />
          </Filter>
          <Filter label="Trạng thái">
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as AppointmentStatus | '');
                reset();
              }}
              className={inputClass}
            >
              {STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </Filter>
          <Filter label="Từ ngày">
            <input
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                reset();
              }}
              className={inputClass}
            />
          </Filter>
          <Filter label="Đến ngày">
            <input
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                reset();
              }}
              className={inputClass}
            />
          </Filter>
        </div>
      </PageHeader>
      <QueryState pending={list.isPending} error={list.error} empty={list.data?.meta.total === 0}>
        <Table head={['Giờ khám', 'Bệnh nhân', 'Bác sĩ', 'Phí', 'Trạng thái', '']}>
          {list.data?.data.map((a) => (
            <tr key={a.id}>
              <td className="px-3 py-2">
                <p>{formatDateTime(a.startAt)}</p>
                <p className="font-mono text-xs text-slate-500">{a.code}</p>
              </td>
              <td className="px-3 py-2">{a.patient.fullName}</td>
              <td className="px-3 py-2">
                {a.doctor.title} {a.doctor.fullName}
              </td>
              <td className="px-3 py-2 tabular-nums">{formatVnd(a.priceAtBooking)}</td>
              <td className="px-3 py-2">
                <StatusBadge status={a.status} />
              </td>
              <td className="px-3 py-2 text-right">
                {a.status === 'CONFIRMED' ? (
                  <Button variant="secondary" onClick={() => setCancelling(a)}>
                    Huỷ hộ
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
        <Pager
          page={page}
          pageSize={PAGE_SIZE}
          total={list.data?.meta.total ?? 0}
          onPage={setPage}
        />
      </QueryState>
      <Dialog
        open={cancelling !== null}
        onClose={() => setCancelling(null)}
        title="Huỷ lịch hẹn (hoàn 100%)"
      >
        {cancelling ? <CancelForm appt={cancelling} onDone={() => setCancelling(null)} /> : null}
      </Dialog>
    </div>
  );
}

function CancelForm({ appt, onDone }: { appt: StaffAppointment; onDone: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => adminApi.cancelAppointment(appt.id, { reason }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['admin', 'appointments'] });
      onDone();
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        cancel.mutate();
      }}
    >
      <p className="text-sm text-slate-700">
        Lịch <span className="font-mono">{appt.code}</span> của {appt.patient.fullName} lúc{' '}
        {formatDateTime(appt.startAt)}. Bệnh nhân được hoàn toàn bộ số tiền và nhận thông báo.
      </p>
      <TextareaField
        label="Lý do"
        rows={3}
        minLength={3}
        maxLength={500}
        required
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <FormError error={cancel.error} />
      <div className="flex justify-end">
        <Button type="submit" loading={cancel.isPending} disabled={reason.trim().length < 3}>
          Xác nhận huỷ
        </Button>
      </div>
    </form>
  );
}
