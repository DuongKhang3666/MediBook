import type { Metadata } from 'next';
import { SpecialtiesManager } from '@/features/admin/components/specialties-manager';

export const metadata: Metadata = { title: 'Chuyên khoa' };

export default function Page() {
  return <SpecialtiesManager />;
}
