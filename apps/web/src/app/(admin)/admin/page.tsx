import type { Metadata } from 'next';
import { AdminOverview } from '@/features/admin/components/admin-overview';

export const metadata: Metadata = { title: 'Quản trị' };

export default function AdminDashboardPage() {
  return <AdminOverview />;
}
