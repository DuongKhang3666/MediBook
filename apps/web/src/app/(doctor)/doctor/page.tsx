import type { Metadata } from 'next';
import { DoctorDay } from '@/features/doctor-appointments/components/doctor-day';

export const metadata: Metadata = { title: 'Lịch khám hôm nay' };

export default function DoctorDashboardPage() {
  return <DoctorDay title="Lịch khám" />;
}
