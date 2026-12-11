'use client';

import { type Appointment, cancelAppointmentSchema, createReviewSchema } from '@medibook/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TextareaField } from '@/components/ui/textarea-field';
import { FormError } from '@/features/auth/components/form-error';
import { formatDateTime, formatVnd } from '@/lib/format';
import { appointmentKeys, appointmentsApi } from '../api/appointments-api';

/** Cancel (CONFIRMED, upcoming) and review (COMPLETED) actions under an appointment. */
export function AppointmentActions({ appt }: { appt: Appointment }) {
  const [dialog, setDialog] = useState<'cancel' | 'review' | null>(null);
  const close = () => setDialog(null);
  if (!appt.cancellation?.allowed && !appt.canReview) return null;
  return (
    <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
      {appt.cancellation?.allowed ? (
        <Button variant="secondary" onClick={() => setDialog('cancel')}>
          Huỷ lịch
        </Button>
      ) : null}
      {appt.canReview ? <Button onClick={() => setDialog('review')}>Đánh giá bác sĩ</Button> : null}
      <Dialog open={dialog === 'cancel'} onClose={close} title="Huỷ lịch hẹn">
        <CancelForm appt={appt} onDone={close} />
      </Dialog>
      <Dialog open={dialog === 'review'} onClose={close} title="Đánh giá buổi khám">
        <ReviewForm appt={appt} onDone={close} />
      </Dialog>
    </div>
  );
}

function CancelForm({ appt, onDone }: { appt: Appointment; onDone: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const refund = appt.cancellation?.refundAmount ?? 0;
  const mutation = useMutation({
    mutationFn: () => appointmentsApi.cancel(appt.id, { reason, expectedRefundAmount: refund }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: appointmentKeys.all });
    },
    // The 24h boundary passed while the dialog was open: show the new amount, cancel nothing.
    onError: () => qc.invalidateQueries({ queryKey: appointmentKeys.all }),
  });

  if (mutation.isSuccess) {
    const refunded = mutation.data.refundAmount;
    return (
      <div className="space-y-4">
        <p role="status" className="text-sm text-slate-700">
          Đã huỷ lịch hẹn.{' '}
          {refunded > 0
            ? `Khoản ${formatVnd(refunded)} đang được hoàn về phương thức thanh toán đã dùng.`
            : 'Khoản thanh toán không được hoàn lại theo chính sách huỷ lịch.'}
        </p>
        <div className="flex justify-end">
          <Button onClick={onDone}>Đóng</Button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const parsed = cancelAppointmentSchema.safeParse({ reason });
        if (!parsed.success) {
          setError('Vui lòng nhập lý do (ít nhất 3 ký tự).');
          return;
        }
        setError(undefined);
        mutation.mutate();
      }}
    >
      <p className="text-sm text-slate-700">
        Lịch khám với {appt.doctor.title} {appt.doctor.fullName} lúc {formatDateTime(appt.startAt)}.
      </p>
      <p
        className={`rounded-lg p-3 text-sm ${refund > 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`}
      >
        {refund > 0
          ? `Bạn sẽ được hoàn ${formatVnd(refund)} về phương thức thanh toán đã dùng.`
          : 'Theo chính sách huỷ lịch (huỷ sát giờ khám), khoản thanh toán sẽ không được hoàn lại.'}
      </p>
      <TextareaField
        label="Lý do huỷ"
        rows={3}
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        error={error}
      />
      <FormError error={mutation.error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          Giữ lịch
        </Button>
        <Button type="submit" loading={mutation.isPending}>
          Xác nhận huỷ
        </Button>
      </div>
    </form>
  );
}

function ReviewForm({ appt, onDone }: { appt: Appointment; onDone: () => void }) {
  const qc = useQueryClient();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string>();
  const mutation = useMutation({
    mutationFn: () =>
      appointmentsApi.review(appt.id, { rating, ...(comment.trim() ? { comment } : {}) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: appointmentKeys.all });
      onDone();
    },
  });

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!createReviewSchema.safeParse({ rating, comment }).success) {
          setError('Vui lòng chọn số sao (1 đến 5).');
          return;
        }
        setError(undefined);
        mutation.mutate();
      }}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-slate-700">
          Bạn đánh giá {appt.doctor.title} {appt.doctor.fullName} thế nào?
        </legend>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer">
              <input
                type="radio"
                name="rating"
                value={n}
                checked={rating === n}
                onChange={() => setRating(n)}
                aria-label={`${n} sao`}
                className="peer sr-only"
              />
              <span
                aria-hidden
                className={`text-3xl peer-focus-visible:outline-2 peer-focus-visible:outline-brand-600 ${n <= rating ? 'text-amber-400' : 'text-slate-300'}`}
              >
                ★
              </span>
            </label>
          ))}
        </div>
        {error ? <p className="mt-1 text-sm text-red-600">{error}</p> : null}
      </fieldset>
      <TextareaField
        label="Nhận xét (không bắt buộc)"
        rows={3}
        maxLength={1000}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
      <FormError error={mutation.error} />
      <div className="flex justify-end">
        <Button type="submit" loading={mutation.isPending}>
          Gửi đánh giá
        </Button>
      </div>
    </form>
  );
}
