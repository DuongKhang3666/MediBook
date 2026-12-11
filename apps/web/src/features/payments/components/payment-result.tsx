'use client';

import type { Payment } from '@medibook/shared';
import Link from 'next/link';
import { useState } from 'react';
import { describeError } from '@/features/auth/components/form-error';
import { formatVnd } from '@/lib/format';
import { returnSourceFrom, usePaymentResult } from '../hooks/use-payment-result';

export function PaymentResult() {
  // Read once: the gateway's query string is only an input for the API's signature check.
  const [source] = useState(() =>
    typeof window === 'undefined'
      ? ({ kind: 'invalid' } as const)
      : returnSourceFrom(window.location.search),
  );
  const result = usePaymentResult(source);

  if (source.kind === 'invalid')
    return (
      <Box
        tone="error"
        title="Không tìm thấy thông tin thanh toán"
        action={<MyAppointmentsLink />}
      />
    );
  if (result.isPending)
    return (
      <Box tone="pending" title="Đang kiểm tra kết quả thanh toán…">
        <p>Vui lòng không đóng trang.</p>
      </Box>
    );
  if (result.isError)
    return (
      <Box
        tone="error"
        title="Không xác minh được kết quả thanh toán"
        action={<MyAppointmentsLink />}
      >
        <p>{describeError(result.error)}</p>
      </Box>
    );

  const p = result.data;
  const appointmentLink = (
    <Link
      href={`/me/booking/${p.appointmentId}`}
      className="font-medium text-brand-600 hover:underline"
    >
      Xem lịch hẹn
    </Link>
  );

  switch (p.status) {
    case 'SUCCEEDED':
      return (
        <Box tone="success" title="Thanh toán thành công" action={appointmentLink}>
          <p>Lịch hẹn của bạn đã được xác nhận. Số tiền: {formatVnd(p.amount)}.</p>
        </Box>
      );
    case 'PENDING':
      return result.timedOut ? (
        <Box
          tone="pending"
          title="Chưa nhận được kết quả từ cổng thanh toán"
          action={appointmentLink}
        >
          <p>
            Nếu tài khoản đã bị trừ tiền, lịch hẹn sẽ được tự động xác nhận trong ít phút. Bạn có
            thể kiểm tra lại trong mục lịch hẹn.
          </p>
        </Box>
      ) : (
        <Box tone="pending" title="Đang chờ xác nhận từ cổng thanh toán…">
          <p>Thường chỉ mất vài giây. Vui lòng không đóng trang.</p>
        </Box>
      );
    case 'REFUND_PENDING':
    case 'REFUNDED':
      return <RefundNotice payment={p} appointmentLink={appointmentLink} />;
    default:
      return (
        <Box tone="error" title="Thanh toán không thành công" action={appointmentLink}>
          <p>
            {p.status === 'EXPIRED' || p.failureReason === 'STRIPE_CANCELED'
              ? 'Thời gian giữ chỗ đã hết nên giao dịch đã bị huỷ. Nếu tài khoản đã bị trừ tiền, khoản này sẽ được hoàn lại tự động.'
              : 'Giao dịch bị huỷ hoặc bị từ chối.'}
          </p>
        </Box>
      );
  }
}

/** Why a paid amount is being returned (failureReason holds the refund reason, SYSTEM_DESIGN 6.8). */
function RefundNotice({
  payment: p,
  appointmentLink,
}: {
  payment: Payment;
  appointmentLink: React.ReactNode;
}) {
  const amount = formatVnd(p.amount);
  const refundText =
    p.status === 'REFUNDED'
      ? `Số tiền ${amount} đã được hoàn lại.`
      : `Số tiền ${amount} sẽ được hoàn lại cho bạn.`;
  switch (p.failureReason) {
    case 'DUPLICATE_PAYMENT':
      return (
        <Box tone="pending" title="Lịch hẹn đã được thanh toán trước đó" action={appointmentLink}>
          <p>
            Lịch hẹn của bạn vẫn được giữ nguyên. Khoản thanh toán trùng này sẽ được hoàn lại.{' '}
            {refundText}
          </p>
        </Box>
      );
    case 'APPOINTMENT_OVERLAP':
      return (
        <Box tone="error" title="Bạn đã có lịch hẹn khác cùng giờ" action={<DoctorsLink />}>
          <p>
            Lịch hẹn này không được xác nhận vì trùng giờ với một lịch đã xác nhận. {refundText}
          </p>
        </Box>
      );
    case 'SLOT_IN_PAST':
      return (
        <Box tone="error" title="Đã quá giờ khám" action={<DoctorsLink />}>
          <p>Kết quả thanh toán đến sau giờ khám nên lịch hẹn không thể xác nhận. {refundText}</p>
        </Box>
      );
    default:
      return (
        <Box tone="error" title="Khung giờ không còn trống" action={<DoctorsLink />}>
          <p>
            Rất tiếc, khung giờ đã được người khác đặt trước khi thanh toán hoàn tất. {refundText}
          </p>
        </Box>
      );
  }
}

const TONES = {
  success: 'border-green-200 bg-green-50 text-green-900',
  pending: 'border-amber-200 bg-amber-50 text-amber-900',
  error: 'border-red-200 bg-red-50 text-red-900',
} as const;

function Box({
  tone,
  title,
  children,
  action,
}: {
  tone: keyof typeof TONES;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section
      role={tone === 'error' ? 'alert' : 'status'}
      aria-live="polite"
      className={`space-y-3 rounded-xl border p-6 text-sm ${TONES[tone]}`}
    >
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
      {action ? <div>{action}</div> : null}
    </section>
  );
}

function MyAppointmentsLink() {
  return (
    <Link href="/me/appointments" className="font-medium text-brand-600 hover:underline">
      Về lịch hẹn của tôi
    </Link>
  );
}

function DoctorsLink() {
  return (
    <Link href="/doctors" className="font-medium text-brand-600 hover:underline">
      Chọn khung giờ khác
    </Link>
  );
}
