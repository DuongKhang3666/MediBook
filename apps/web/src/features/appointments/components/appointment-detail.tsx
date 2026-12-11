'use client';

import type { AppointmentDetail, AppointmentPayment } from '@medibook/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';
import { Avatar } from '@/features/catalog/components/doctor-card';
import { formatDateTime, formatTime, formatVnd } from '@/lib/format';
import { downloadIcs } from '@/lib/ics';
import { appointmentKeys, appointmentsApi } from '../api/appointments-api';
import { AppointmentActions } from './appointment-actions';
import { StatusBadge } from './status-badge';

const PROVIDER_LABEL: Record<AppointmentPayment['provider'], string> = {
  VNPAY: 'VNPay',
  MOMO: 'Ví MoMo',
  STRIPE: 'Thẻ quốc tế (Stripe)',
  DEMO: 'Cổng DEMO (mô phỏng)',
};

const PAYMENT_STATUS_LABEL: Record<AppointmentPayment['status'], string> = {
  PENDING: 'Chờ thanh toán',
  SUCCEEDED: 'Đã thanh toán',
  FAILED: 'Thất bại',
  EXPIRED: 'Hết hạn',
  REFUND_PENDING: 'Đang hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
};

/** One appointment of the signed-in patient (GET /appointments/:id). */
export function AppointmentDetailView({ appointmentId }: { appointmentId: string }) {
  const appt = useQuery({
    queryKey: appointmentKeys.detail(appointmentId),
    queryFn: () => appointmentsApi.get(appointmentId),
  });

  if (appt.isPending) {
    return (
      <div role="status" aria-label="Đang tải" className="space-y-4">
        <div className="h-36 animate-pulse rounded-xl bg-slate-100" />
        <div className="h-28 animate-pulse rounded-xl bg-slate-100" />
      </div>
    );
  }
  if (appt.isError) {
    return (
      <div role="alert" className="space-y-3 text-sm">
        <p className="text-red-600">{describeError(appt.error)}</p>
        <BackLink />
      </div>
    );
  }

  const a = appt.data;
  const upcoming = new Date(a.startAt).getTime() > Date.now();
  const canAddToCalendar = upcoming && (a.status === 'CONFIRMED' || a.status === 'CHECKED_IN');

  return (
    <div className="space-y-6">
      <BackLink />

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex gap-4">
            <Avatar name={a.doctor.fullName} url={a.doctor.avatarUrl} />
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-brand-600">
                {a.doctor.specialtyName}
              </p>
              <Link href={`/doctors/${a.doctor.id}`} className="font-semibold hover:underline">
                {a.doctor.title} {a.doctor.fullName}
              </Link>
              <p className="text-sm text-slate-700">
                {formatDateTime(a.startAt)} – {formatTime(a.endAt)}
              </p>
            </div>
          </div>
          <StatusBadge status={a.status} />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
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
        {a.status === 'PENDING_PAYMENT' ? (
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Lịch hẹn đang chờ thanh toán.{' '}
            <Link href={`/me/booking/${a.id}`} className="font-medium underline">
              Tiếp tục thanh toán
            </Link>
          </div>
        ) : null}
        {canAddToCalendar ? (
          <Button variant="secondary" onClick={() => addToCalendar(a)}>
            Thêm vào lịch (.ics)
          </Button>
        ) : null}
      </section>

      {a.doctorNotes ? (
        <Section title="Ghi chú của bác sĩ">
          <p className="whitespace-pre-line text-sm text-slate-700">{a.doctorNotes}</p>
        </Section>
      ) : null}

      <Section title="Thanh toán">
        {a.payment ? (
          <PaymentSummary payment={a.payment} />
        ) : (
          <p className="text-sm text-slate-600">Chưa có giao dịch thanh toán.</p>
        )}
      </Section>

      <Section title="Lịch sử">
        <Timeline appt={a} />
      </Section>

      <AppointmentActions appt={a} />
    </div>
  );
}

function addToCalendar(a: AppointmentDetail) {
  const doctor = `${a.doctor.title} ${a.doctor.fullName}`.trim();
  downloadIcs(
    {
      uid: `${a.id}@medibook`,
      start: new Date(a.startAt),
      end: new Date(a.endAt),
      summary: `Khám bệnh với ${doctor}`,
      description: `Chuyên khoa ${a.doctor.specialtyName}. Mã lịch hẹn ${a.code}.`,
    },
    `medibook-${a.code}.ics`,
  );
}

function PaymentSummary({ payment: p }: { payment: AppointmentPayment }) {
  const lateCancel = p.failureReason === 'CANCELLED_LATE_NO_REFUND';
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
      <dt className="text-slate-500">Phương thức</dt>
      <dd>{PROVIDER_LABEL[p.provider]}</dd>
      <dt className="text-slate-500">Trạng thái</dt>
      <dd className="font-medium">{PAYMENT_STATUS_LABEL[p.status]}</dd>
      <dt className="text-slate-500">Số tiền</dt>
      <dd>{formatVnd(p.amount)}</dd>
      {p.paidAt ? (
        <>
          <dt className="text-slate-500">Thanh toán lúc</dt>
          <dd>{formatDateTime(p.paidAt)}</dd>
        </>
      ) : null}
      {p.refundedAmount > 0 ? (
        <>
          <dt className="text-slate-500">Đã hoàn</dt>
          <dd>{formatVnd(p.refundedAmount)}</dd>
        </>
      ) : null}
      {p.status === 'REFUND_PENDING' ? (
        <dd className="col-span-2 text-slate-600">
          Khoản tiền đang được hoàn về phương thức thanh toán đã dùng; thời gian nhận tiền tuỳ ngân
          hàng hoặc ví.
        </dd>
      ) : null}
      {lateCancel ? (
        <dd className="col-span-2 text-slate-600">
          Lịch huỷ sát giờ khám nên khoản thanh toán không được hoàn lại theo chính sách.
        </dd>
      ) : null}
    </dl>
  );
}

function Timeline({ appt: a }: { appt: AppointmentDetail }) {
  const events: { at: string; label: string; note?: string | null }[] = [
    { at: a.createdAt, label: 'Đặt lịch' },
    ...(a.confirmedAt ? [{ at: a.confirmedAt, label: 'Xác nhận lịch hẹn' }] : []),
    ...(a.checkedInAt ? [{ at: a.checkedInAt, label: 'Check-in tại phòng khám' }] : []),
    ...(a.completedAt ? [{ at: a.completedAt, label: 'Hoàn thành buổi khám' }] : []),
    ...(a.cancelledAt ? [{ at: a.cancelledAt, label: 'Huỷ lịch', note: a.cancelReason }] : []),
  ];
  return (
    <ol className="space-y-3 border-l border-slate-200 pl-4 text-sm">
      {events.map((e) => (
        <li key={e.label} className="relative">
          <span
            aria-hidden
            className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-brand-500"
          />
          <p className="font-medium text-slate-900">{e.label}</p>
          <p className="text-slate-500">{formatDateTime(e.at)}</p>
          {e.note ? <p className="text-slate-600">Lý do: {e.note}</p> : null}
        </li>
      ))}
    </ol>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function BackLink() {
  return (
    <Link href="/me/appointments" className="text-sm text-brand-600 hover:underline">
      ← Lịch hẹn của tôi
    </Link>
  );
}
