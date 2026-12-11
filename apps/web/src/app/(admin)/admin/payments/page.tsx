import type { Metadata } from 'next';
import { PaymentsTable } from '@/features/admin/components/payments-table';

export const metadata: Metadata = { title: 'Giao dịch' };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ needsAttention?: string }>;
}) {
  const { needsAttention } = await searchParams;
  return <PaymentsTable initialNeedsAttention={needsAttention === '1'} />;
}
