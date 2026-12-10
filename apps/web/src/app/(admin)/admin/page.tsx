import type { Metadata } from 'next';
import { AccountSummary } from '@/features/auth/components/account-summary';

export const metadata: Metadata = { title: 'Quản trị' };

export default function AdminDashboardPage() {
  return (
    <AccountSummary title="Trang quản trị" note="KPI và biểu đồ sẽ hiển thị ở đây (Phase 6)." />
  );
}
