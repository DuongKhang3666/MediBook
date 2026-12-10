import type { Metadata } from 'next';
import { AccountSummary } from '@/features/auth/components/account-summary';

export const metadata: Metadata = { title: 'Bác sĩ' };

export default function DoctorDashboardPage() {
  return (
    <AccountSummary
      title="Bảng điều khiển bác sĩ"
      note="Lịch khám hôm nay sẽ hiển thị ở đây (Phase 3)."
    />
  );
}
