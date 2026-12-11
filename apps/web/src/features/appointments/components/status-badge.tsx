import type { AppointmentStatus } from '@medibook/shared';

const LABEL: Record<AppointmentStatus, { text: string; className: string }> = {
  PENDING_PAYMENT: {
    text: 'Chờ thanh toán',
    className: 'bg-amber-50 text-amber-800 ring-amber-200',
  },
  CONFIRMED: { text: 'Đã xác nhận', className: 'bg-green-50 text-green-800 ring-green-200' },
  CHECKED_IN: { text: 'Đã check-in', className: 'bg-sky-50 text-sky-800 ring-sky-200' },
  COMPLETED: { text: 'Đã khám', className: 'bg-slate-100 text-slate-700 ring-slate-200' },
  CANCELLED: { text: 'Đã huỷ', className: 'bg-slate-100 text-slate-500 ring-slate-200' },
  EXPIRED: { text: 'Hết hạn giữ chỗ', className: 'bg-slate-100 text-slate-500 ring-slate-200' },
  NO_SHOW: { text: 'Không đến', className: 'bg-red-50 text-red-700 ring-red-200' },
};

export function StatusBadge({ status }: { status: AppointmentStatus }) {
  const { text, className } = LABEL[status];
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${className}`}
    >
      {text}
    </span>
  );
}
