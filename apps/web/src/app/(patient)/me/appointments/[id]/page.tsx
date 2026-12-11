import type { Metadata } from 'next';
import { AppointmentDetailView } from '@/features/appointments/components/appointment-detail';

export const metadata: Metadata = { title: 'Chi tiết lịch hẹn' };

export default async function AppointmentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Chi tiết lịch hẹn</h1>
      <AppointmentDetailView appointmentId={id} />
    </div>
  );
}
