import type { Metadata } from 'next';
import { AdminNotificationList } from '@/features/admin/components/admin-notification-list';

export const metadata: Metadata = { title: 'Thông báo' };

export default function NotificationsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Thông báo</h1>
      <AdminNotificationList />
    </div>
  );
}
