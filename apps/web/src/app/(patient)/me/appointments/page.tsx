import type { Metadata } from 'next';
import { MyAppointments } from '@/features/appointments/components/my-appointments';

export const metadata: Metadata = { title: 'Lịch hẹn của tôi' };

export default function MyAppointmentsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Lịch hẹn của tôi</h1>
      <MyAppointments />
    </div>
  );
}
