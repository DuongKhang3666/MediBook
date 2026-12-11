import type { Metadata } from 'next';
import { DemoGateway } from '@/features/payments/components/demo-gateway';

// The link carries a signature: never leak it through the Referer header or search engines.
export const metadata: Metadata = {
  title: 'Cổng thanh toán DEMO',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Simulated gateway (cổng DEMO); the API refuses it unless PAYMENT_DEMO_ENABLED. */
export default async function DemoGatewayPage({ searchParams }: { searchParams: SearchParams }) {
  const q = await searchParams;
  return (
    <DemoGateway
      txnRef={first(q.txnRef)}
      amount={first(q.amount)}
      expiresAt={first(q.expiresAt)}
      sig={first(q.sig)}
    />
  );
}
