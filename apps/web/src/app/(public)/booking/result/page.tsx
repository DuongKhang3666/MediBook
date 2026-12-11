import type { Metadata } from 'next';
import { PaymentResult } from '@/features/payments/components/payment-result';

export const metadata: Metadata = { title: 'Kết quả thanh toán', referrer: 'no-referrer' };

export default function PaymentResultPage() {
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <h1 className="text-2xl font-bold">Kết quả thanh toán</h1>
      <PaymentResult />
    </div>
  );
}
