'use client';

import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';

const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '';
let stripePromise: Promise<Stripe | null> | null = null;
const getStripe = () => (stripePromise ??= loadStripe(publishableKey));

interface Props {
  paymentId: string;
  clientSecret: string;
}

/**
 * Stripe Payment Element (SYSTEM_DESIGN 8.4). The card result shown here is only a hint: the
 * booking is confirmed by the webhook, so we always continue to the result page, which polls the API.
 */
export function StripeCardForm(props: Props) {
  if (!publishableKey)
    return (
      <p role="alert" className="text-sm text-red-600">
        Thanh toán thẻ quốc tế chưa được cấu hình trên trang web.
      </p>
    );
  return (
    <Elements stripe={getStripe()} options={{ clientSecret: props.clientSecret, locale: 'vi' }}>
      <CardForm {...props} />
    </Elements>
  );
}

function CardForm({ paymentId }: Props) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);
    const resultUrl = `/booking/result?paymentId=${encodeURIComponent(paymentId)}`;
    const { error: confirmError } = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: `${window.location.origin}${resultUrl}` },
      redirect: 'if_required',
    });
    if (confirmError) {
      // Card declined or validation error: the patient can fix it and retry on this form.
      setError(confirmError.message ?? 'Thanh toán không thành công.');
      setSubmitting(false);
      return;
    }
    router.push(resultUrl);
  };

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <PaymentElement />
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <Button
        type="submit"
        className="w-full"
        loading={submitting}
        disabled={!stripe || submitting}
      >
        Xác nhận thanh toán
      </Button>
    </form>
  );
}
