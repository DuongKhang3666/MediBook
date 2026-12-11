'use client';

import { NotificationList } from '@/features/notifications/components/notification-list';

/** Payment incident alerts open the payments list filtered to "needs attention". */
export function AdminNotificationList() {
  return (
    <NotificationList
      linkFor={(n) => (n.data?.paymentId ? '/admin/payments?needsAttention=1' : null)}
    />
  );
}
