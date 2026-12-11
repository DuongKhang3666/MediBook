'use client';

import { NotificationList } from '@/features/notifications/components/notification-list';

export default function PatientNotificationsPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Thông báo</h1>
      <NotificationList
        linkFor={(n) => (n.data?.appointmentId ? `/me/appointments/${n.data.appointmentId}` : null)}
      />
    </div>
  );
}
