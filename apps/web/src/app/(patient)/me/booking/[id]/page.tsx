import type { Metadata } from 'next';
import { Checkout } from '@/features/appointments/components/checkout';

export const metadata: Metadata = { title: 'Xác nhận đặt lịch' };

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Xác nhận đặt lịch</h1>
      <Checkout appointmentId={id} />
    </div>
  );
}
