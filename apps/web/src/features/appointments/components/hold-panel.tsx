'use client';

import { ErrorCode, type SlotView } from '@medibook/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/auth-provider';
import { describeError } from '@/features/auth/components/form-error';
import { ApiError } from '@/lib/api-client';
import { formatClinicDate, formatTime, formatVnd } from '@/lib/format';
import { appointmentsApi } from '../api/appointments-api';

interface Props {
  doctorId: string;
  date: string;
  slot: SlotView;
  fee: number;
  /** Called just before the hold request, so the grid ignores its own `slot:held` event. */
  onHolding?: (slotId: string) => void;
  onCancel: () => void;
}

/** Confirms the chosen slot, collects an optional reason and places the hold. */
export function HoldPanel({ doctorId, date, slot, fee, onHolding, onCancel }: Props) {
  const { status, user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');

  const hold = useMutation({
    mutationFn: () => {
      onHolding?.(slot.id);
      return appointmentsApi.hold({
        slotId: slot.id,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
    },
    onSuccess: (res) => router.push(`/me/booking/${res.appointmentId}`),
    onError: (err) => {
      // Someone else got there first: refresh the grid so the slot shows as taken.
      if (err instanceof ApiError && err.code !== ErrorCode.APPOINTMENT_OVERLAP) {
        void queryClient.invalidateQueries({ queryKey: ['slots', doctorId, date] });
      }
    },
  });

  const when = `${formatTime(slot.startAt)}, ${formatClinicDate(date)}`;

  return (
    <div
      role="region"
      aria-label="Xác nhận khung giờ"
      className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4"
    >
      <p className="text-sm">
        Bạn chọn <span className="font-semibold capitalize">{when}</span> · Phí khám{' '}
        <span className="font-semibold">{formatVnd(fee)}</span>
      </p>
      {status === 'loading' ? null : !user ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link
            href={`/login?next=${encodeURIComponent(pathname)}`}
            className="rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700"
          >
            Đăng nhập để đặt lịch
          </Link>
          <button type="button" onClick={onCancel} className="text-slate-600 hover:underline">
            Chọn giờ khác
          </button>
        </div>
      ) : user.role !== 'PATIENT' ? (
        <p className="text-sm text-slate-600">Chỉ tài khoản bệnh nhân mới đặt lịch được.</p>
      ) : (
        <>
          <label className="block space-y-1 text-sm">
            <span className="font-medium text-slate-700">Lý do khám (không bắt buộc)</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder="Ví dụ: đau đầu kéo dài 3 ngày"
              className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            />
          </label>
          {hold.isError ? (
            <p role="alert" className="text-sm text-red-600">
              {describeError(hold.error)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={() => hold.mutate()} loading={hold.isPending}>
              Giữ chỗ 10 phút
            </Button>
            <button
              type="button"
              onClick={onCancel}
              className="text-sm text-slate-600 hover:underline"
            >
              Chọn giờ khác
            </button>
          </div>
          <p className="text-xs text-slate-500">
            Khung giờ được giữ riêng cho bạn trong 10 phút để thanh toán.
          </p>
        </>
      )}
    </div>
  );
}
