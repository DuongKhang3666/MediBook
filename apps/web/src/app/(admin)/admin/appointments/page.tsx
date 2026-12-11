import type { Metadata } from 'next';
import { AppointmentsTable } from '@/features/admin/components/appointments-table';

export const metadata: Metadata = { title: 'Lịch hẹn' };

export default function Page() {
  return <AppointmentsTable />;
}
