'use client';

import type { DemoPaymentOutcome } from '@medibook/shared';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';
import { formatDateTime, formatVnd } from '@/lib/format';
import { paymentsApi } from '../api/payments-api';

export interface DemoGatewayProps {
  txnRef?: string;
  amount?: string;
  expiresAt?: string;
  sig?: string;
}

const CHOICES: { outcome: DemoPaymentOutcome; label: string; variant: 'primary' | 'secondary' }[] =
  [
    { outcome: 'SUCCESS', label: 'Thanh toán thành công', variant: 'primary' },
    { outcome: 'FAILED', label: 'Thất bại', variant: 'secondary' },
    { outcome: 'CANCELLED', label: 'Huỷ', variant: 'secondary' },
  ];

/** Only our own result page: the response is followed as a client-side navigation. */
const RETURN_URL = /^\/booking\/result\?[\w=&%-]*$/;

/**
 * Simulated gateway page (PAYMENT_DEMO_ENABLED only). The amount shown comes from the link; the
 * API checks the link's signature against the stored payment and settles the outcome through a
 * signed callback, so nothing here decides the payment state.
 */
export function DemoGateway({ txnRef, amount, expiresAt, sig }: DemoGatewayProps) {
  const router = useRouter();
  const simulate = useMutation({
    mutationFn: (outcome: DemoPaymentOutcome) =>
      paymentsApi.simulateDemo({ txnRef: txnRef ?? '', outcome, sig: sig ?? '' }),
    onSuccess: (res) => {
      router.push(RETURN_URL.test(res.returnUrl) ? res.returnUrl : '/me/appointments');
    },
  });

  const vnd = amount && /^\d{1,12}$/.test(amount) ? Number(amount) : null;
  const expires = expiresAt && !Number.isNaN(Date.parse(expiresAt)) ? expiresAt : null;
  const valid =
    !!txnRef &&
    /^[0-9A-Za-z]{1,64}$/.test(txnRef) &&
    !!sig &&
    /^[0-9a-f]{64}$/.test(sig) &&
    vnd !== null;

  return (
    <section
      aria-labelledby="demo-gateway-title"
      className="mx-auto max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <header className="flex items-center justify-between bg-slate-900 px-5 py-3 text-white">
        <h1 id="demo-gateway-title" className="text-base font-semibold">
          Cổng thanh toán DEMO
        </h1>
        <span className="rounded bg-amber-400 px-2 py-0.5 text-xs font-semibold text-slate-900">
          Mô phỏng
        </span>
      </header>

      <div className="space-y-5 p-5">
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Cổng mô phỏng, chỉ dùng khi demo
        </p>

        {valid ? (
          <>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-slate-500">Số tiền</dt>
                <dd className="text-2xl font-bold text-slate-900">{formatVnd(vnd)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Mã giao dịch</dt>
                <dd className="font-mono text-slate-800 break-all">{txnRef}</dd>
              </div>
              {expires ? (
                <div>
                  <dt className="text-slate-500">Hết hạn lúc</dt>
                  <dd className="text-slate-800">{formatDateTime(expires)}</dd>
                </div>
              ) : null}
            </dl>

            {simulate.isError ? (
              <p role="alert" className="text-sm text-red-600">
                {describeError(simulate.error)}
              </p>
            ) : null}

            <div className="grid gap-2">
              {CHOICES.map((c) => (
                <Button
                  key={c.outcome}
                  variant={c.variant}
                  className="w-full"
                  disabled={simulate.isPending || simulate.isSuccess}
                  loading={simulate.isPending && simulate.variables === c.outcome}
                  onClick={() => simulate.mutate(c.outcome)}
                >
                  {c.label}
                </Button>
              ))}
            </div>
          </>
        ) : (
          <p role="alert" className="text-sm text-red-600">
            Liên kết thanh toán không hợp lệ. Vui lòng quay lại lịch hẹn và thử thanh toán lại.
          </p>
        )}
      </div>
    </section>
  );
}
