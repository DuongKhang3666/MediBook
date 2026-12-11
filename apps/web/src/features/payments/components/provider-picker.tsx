'use client';

import type { PaymentProvidersResponse } from '@medibook/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';
import { paymentKeys, paymentsApi } from '../api/payments-api';
import { StripeCardForm } from './stripe-card-form';

/** From the Zod contract (includes DEMO). */
type PaymentProvider = PaymentProvidersResponse['providers'][number];

const LABEL: Record<PaymentProvider, { name: string; note: string }> = {
  VNPAY: { name: 'VNPay', note: 'Thẻ ATM nội địa, QR ngân hàng' },
  MOMO: { name: 'Ví MoMo', note: 'Thanh toán bằng ứng dụng MoMo' },
  STRIPE: { name: 'Thẻ quốc tế', note: 'Visa, Mastercard (Stripe)' },
  DEMO: { name: 'Cổng DEMO (mô phỏng)', note: 'Không trừ tiền thật, chỉ dùng khi demo' },
};

/** Gateway choice + "Pay". Redirect gateways leave the site; the result page confirms via the API. */
export function ProviderPicker({
  appointmentId,
  disabled,
}: {
  appointmentId: string;
  disabled?: boolean;
}) {
  const providers = useQuery({
    queryKey: paymentKeys.providers,
    queryFn: paymentsApi.providers,
    staleTime: 300_000,
  });
  const [choice, setChoice] = useState<PaymentProvider | null>(null);
  const selected = choice ?? providers.data?.[0] ?? null;

  const pay = useMutation({
    mutationFn: (provider: PaymentProvider) => paymentsApi.create({ appointmentId, provider }),
    onSuccess: (res) => {
      if (res.payUrl) window.location.assign(res.payUrl);
    },
  });

  if (providers.isPending) return <div className="h-24 animate-pulse rounded-lg bg-white" />;
  if (providers.isError || providers.data.length === 0)
    return (
      <p className="rounded-lg border border-dashed border-amber-300 bg-white p-4 text-sm text-slate-600">
        Hiện chưa có cổng thanh toán nào được cấu hình. Vui lòng thử lại sau.
      </p>
    );

  return (
    <div className="space-y-3">
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">Chọn cách thanh toán</legend>
        {providers.data.map((p) => (
          <label
            key={p}
            className={`flex cursor-pointer items-center gap-3 rounded-lg border bg-white p-3 text-sm ${
              selected === p ? 'border-brand-600 ring-2 ring-brand-100' : 'border-slate-300'
            }`}
          >
            <input
              type="radio"
              name="provider"
              value={p}
              checked={selected === p}
              onChange={() => {
                setChoice(p);
                pay.reset();
              }}
              className="size-4"
            />
            <span>
              <span className="block font-medium">{LABEL[p].name}</span>
              <span className="block text-xs text-slate-500">{LABEL[p].note}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {pay.isError ? (
        <p role="alert" className="text-sm text-red-600">
          {describeError(pay.error)}
        </p>
      ) : null}
      {pay.isSuccess && pay.data.clientSecret ? (
        disabled ? (
          <p role="alert" className="text-sm text-red-600">
            Thời gian giữ chỗ đã hết, không thể thanh toán tiếp.
          </p>
        ) : (
          <StripeCardForm paymentId={pay.data.paymentId} clientSecret={pay.data.clientSecret} />
        )
      ) : null}
      {pay.isSuccess && pay.data.clientSecret ? null : (
        <Button
          className="w-full"
          disabled={disabled || !selected || pay.isPending || (pay.isSuccess && !!pay.data.payUrl)}
          loading={pay.isPending || (pay.isSuccess && !!pay.data.payUrl)}
          onClick={() => selected && pay.mutate(selected)}
        >
          Thanh toán
        </Button>
      )}
    </div>
  );
}
