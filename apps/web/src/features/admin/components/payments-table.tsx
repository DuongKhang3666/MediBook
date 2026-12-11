'use client';

import { type AdminPayment, type PaymentStatus } from '@medibook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { FormError } from '@/features/auth/components/form-error';
import { formatDateTime, formatVnd } from '@/lib/format';
import { adminApi } from '../api';
import { Filter, inputClass, PageHeader, Pager, QueryState, Table } from './ui';

const STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING: 'Chờ thanh toán',
  SUCCEEDED: 'Thành công',
  FAILED: 'Thất bại',
  EXPIRED: 'Hết hạn',
  REFUND_PENDING: 'Đang hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
};
const PAGE_SIZE = 20;

export function PaymentsTable({
  initialNeedsAttention = false,
}: {
  initialNeedsAttention?: boolean;
}) {
  const [status, setStatus] = useState<PaymentStatus | ''>('');
  const [needsAttention, setNeedsAttention] = useState(initialNeedsAttention);
  const [page, setPage] = useState(1);
  const [refunding, setRefunding] = useState<AdminPayment | null>(null);
  const query = {
    status: status || undefined,
    needsAttention: needsAttention ? 'true' : undefined,
    page,
    pageSize: PAGE_SIZE,
  };
  const list = useQuery({
    queryKey: ['admin', 'payments', query],
    queryFn: () => adminApi.payments(query as Parameters<typeof adminApi.payments>[0]),
    placeholderData: (prev) => prev,
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Giao dịch">
        <div className="flex flex-wrap items-end gap-3">
          <Filter label="Trạng thái">
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as PaymentStatus | '');
                setPage(1);
              }}
              className={inputClass}
            >
              <option value="">Tất cả</option>
              {(Object.keys(STATUS_LABEL) as PaymentStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Filter>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={needsAttention}
              onChange={(e) => {
                setNeedsAttention(e.target.checked);
                setPage(1);
              }}
            />
            Chỉ giao dịch cần xử lý
          </label>
        </div>
      </PageHeader>
      <QueryState pending={list.isPending} error={list.error} empty={list.data?.meta.total === 0}>
        <Table head={['Thời gian', 'Lịch hẹn', 'Cổng', 'Số tiền', 'Trạng thái', '']}>
          {list.data?.data.map((p) => (
            <tr key={p.id}>
              <td className="px-3 py-2 text-xs">{formatDateTime(p.paidAt ?? p.createdAt)}</td>
              <td className="px-3 py-2">
                <p className="font-mono text-xs">{p.appointmentCode}</p>
                <p className="text-xs text-slate-500">{p.patientName}</p>
              </td>
              <td className="px-3 py-2">{p.provider}</td>
              <td className="px-3 py-2 tabular-nums">
                {formatVnd(p.amount)}
                {p.refundedAmount > 0 ? (
                  <p className="text-xs text-slate-500">đã hoàn {formatVnd(p.refundedAmount)}</p>
                ) : null}
              </td>
              <td className="px-3 py-2">
                <p>{STATUS_LABEL[p.status]}</p>
                {p.failureReason ? (
                  <p className="max-w-48 truncate text-xs text-slate-500" title={p.failureReason}>
                    {p.failureReason}
                  </p>
                ) : null}
              </td>
              <td className="px-3 py-2 text-right">
                {p.status === 'SUCCEEDED' && p.amount > p.refundedAmount ? (
                  <Button variant="secondary" onClick={() => setRefunding(p)}>
                    Hoàn tiền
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
        open={refunding !== null}
        onClose={() => setRefunding(null)}
        title="Hoàn tiền thủ công"
      >
        {refunding ? <RefundForm payment={refunding} onDone={() => setRefunding(null)} /> : null}
      </Dialog>
    </div>
  );
}

function RefundForm({ payment, onDone }: { payment: AdminPayment; onDone: () => void }) {
  const qc = useQueryClient();
  const amount = payment.amount - payment.refundedAmount;
  const [reason, setReason] = useState('');
  const refund = useMutation({
    mutationFn: () => adminApi.refund(payment.id, { reason }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['admin', 'payments'] });
      onDone();
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        refund.mutate();
      }}
    >
      <p className="text-sm text-slate-700">
        Hoàn toàn bộ {formatVnd(amount)} của giao dịch {payment.provider} (lịch{' '}
        <span className="font-mono">{payment.appointmentCode}</span>) qua cổng thanh toán. Không thể
        thu hồi sau khi hoàn.
      </p>
      <FormField
        label="Lý do"
        minLength={3}
        maxLength={200}
        required
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <FormError error={refund.error} />
      <div className="flex justify-end">
        <Button type="submit" loading={refund.isPending} disabled={reason.trim().length < 3}>
          Hoàn {formatVnd(amount)}
        </Button>
      </div>
    </form>
  );
}
