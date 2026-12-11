'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';
import { Avatar } from '@/features/catalog/components/doctor-card';
import { formatDateTime, formatVnd } from '@/lib/format';
import { appointmentKeys, appointmentsApi } from '../api/appointments-api';
import { formatCountdown, useCountdown } from '../hooks/use-countdown';
import { StatusBadge } from './status-badge';

/**
 * Checkout for a held appointment (SYSTEM_DESIGN 13.3): summary, a clock-skew corrected countdown,
 * and release. Payment provider buttons arrive in Phase 4.
 */
export function Checkout({ appointmentId }: { appointmentId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const appt = useQuery({
    queryKey: appointmentKeys.detail(appointmentId),
    queryFn: () => appointmentsApi.get(appointmentId),
  });
  const pending = appt.data?.status === 'PENDING_PAYMENT';
  const left = useCountdown(pending ? (appt.data?.holdExpiresAt ?? null) : null);
  const expired = pending && left === 0;

  const release = useMutation({
    mutationFn: () => appointmentsApi.releaseHold(appointmentId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: appointmentKeys.all });
      router.push(appt.data ? `/doctors/${appt.data.doctor.id}` : '/doctors');
    },
  });

  if (appt.isPending) return <div className="h-64 animate-pulse rounded-xl bg-slate-100" />;
  if (appt.isError)
    return (
      <div role="alert" className="space-y-3 text-sm">
        <p className="text-red-600">{describeError(appt.error)}</p>
        <Link href="/me/appointments" className="font-medium text-brand-600 hover:underline">
          Về lịch hẹn của tôi
        </Link>
      </div>
    );

  const a = appt.data;
  const backToDoctor = `/doctors/${a.doctor.id}`;

  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex gap-4">
            <Avatar name={a.doctor.fullName} url={a.doctor.avatarUrl} />
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-brand-600">
                {a.doctor.specialtyName}
              </p>
              <p className="font-semibold">
                {a.doctor.title} {a.doctor.fullName}
              </p>
              <p className="text-sm text-slate-700">{formatDateTime(a.startAt)}</p>
            </div>
          </div>
          <StatusBadge status={expired ? 'EXPIRED' : a.status} />
        </div>
        <dl className="grid grid-cols-2 gap-y-1 text-sm">
          <dt className="text-slate-500">Mã lịch hẹn</dt>
          <dd className="font-mono font-medium">{a.code}</dd>
          <dt className="text-slate-500">Phí khám</dt>
          <dd className="font-medium">{formatVnd(a.priceAtBooking)}</dd>
          {a.reason ? (
            <>
              <dt className="text-slate-500">Lý do khám</dt>
              <dd>{a.reason}</dd>
            </>
          ) : null}
        </dl>
      </section>

      {pending && !expired ? (
        <section className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-5">
          <p className="text-sm text-amber-900">
            Khung giờ đang được giữ cho bạn. Thời gian còn lại:{' '}
            <span role="timer" aria-live="off" className="font-mono text-lg font-bold tabular-nums">
              {formatCountdown(left)}
            </span>
          </p>
          {/* Announce only the last minute, not every tick. */}
          <p aria-live="polite" className="sr-only">
            {left > 0 && left <= 60_000 ? 'Còn dưới 1 phút để thanh toán' : ''}
          </p>
          <div className="rounded-lg border border-dashed border-amber-300 bg-white p-4 text-sm text-slate-600">
            Thanh toán trực tuyến (VNPay, MoMo, thẻ quốc tế) sẽ có ở bước tiếp theo.
          </div>
          {release.isError ? (
            <p role="alert" className="text-sm text-red-600">
              {describeError(release.error)}
            </p>
          ) : null}
          <Button variant="secondary" onClick={() => release.mutate()} loading={release.isPending}>
            Huỷ giữ chỗ
          </Button>
        </section>
      ) : expired || a.status === 'EXPIRED' || a.status === 'CANCELLED' ? (
        <section
          role="alert"
          className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-5 text-sm"
        >
          <p>
            {a.status === 'CANCELLED'
              ? 'Bạn đã huỷ giữ chỗ này.'
              : 'Đã hết thời gian giữ chỗ. Vui lòng chọn lại khung giờ.'}
          </p>
          <Link
            href={backToDoctor}
            className="inline-flex rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700"
          >
            Chọn lại khung giờ
          </Link>
        </section>
      ) : (
        <section className="space-y-2 rounded-xl border border-green-200 bg-green-50 p-5 text-sm text-green-900">
          <p>Lịch hẹn đã được xác nhận.</p>
          <Link href="/me/appointments" className="font-medium text-brand-700 hover:underline">
            Xem lịch hẹn của tôi
          </Link>
        </section>
      )}
    </div>
  );
}
