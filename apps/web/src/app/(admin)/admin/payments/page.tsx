import type { Metadata } from 'next';
import { PaymentsTable } from '@/features/admin/components/payments-table';

export const metadata: Metadata = { title: 'Giao dịch' };

export default function Page() {
  return <PaymentsTable />;
}
