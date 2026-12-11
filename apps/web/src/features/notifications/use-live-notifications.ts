'use client';

import { type NotificationNewPayload, SocketEvent } from '@medibook/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { getNotificationsSocket } from '@/lib/socket';
import { notificationKeys } from './api';

/**
 * Keeps notification queries fresh from `notification:new` (and after a reconnect, when events
 * may have been missed). Returns the latest arrival so the bell can announce it.
 */
export function useLiveNotifications(): NotificationNewPayload | null {
  const queryClient = useQueryClient();
  const [latest, setLatest] = useState<NotificationNewPayload | null>(null);

  useEffect(() => {
    const socket = getNotificationsSocket();
    const refresh = () => void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    const onNew = (n: NotificationNewPayload) => {
      setLatest(n);
      refresh();
    };
    socket.on(SocketEvent.NOTIFICATION_NEW, onNew);
    socket.on('connect', refresh);
    return () => {
      socket.off(SocketEvent.NOTIFICATION_NEW, onNew);
      socket.off('connect', refresh);
    };
  }, [queryClient]);

  return latest;
}
