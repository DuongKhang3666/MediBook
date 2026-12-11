import type { Metadata } from 'next';
import { DoctorsManager } from '@/features/admin/components/doctors-manager';

export const metadata: Metadata = { title: 'Bác sĩ' };

export default function Page() {
  return <DoctorsManager />;
}
