'use client';

import { type NotificationNewPayload, SocketEvent } from '@medibook/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { appointmentKeys } from '@/features/appointments/api/appointments-api';
import { doctorAppointmentKeys } from '@/features/doctor-appointments/api';
import { getNotificationsSocket } from '@/lib/socket';
import { notificationKeys } from './api';

/**
 * Keeps notification queries fresh from `notification:new` (and after a reconnect, when events
 * may have been missed). A notification about an appointment also refreshes the appointment lists:
 * the doctor's day view and the patient's own list update without F5. Invalidating a key with no
 * cached query is a no-op, so the role does not need checking.
 * Returns the latest arrival so the bell can announce it.
 */
export function useLiveNotifications(): NotificationNewPayload | null {
  const queryClient = useQueryClient();
  const [latest, setLatest] = useState<NotificationNewPayload | null>(null);

  useEffect(() => {
    const socket = getNotificationsSocket();
    const refreshNotifications = () =>
      void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    const refreshAppointments = () => {
      void queryClient.invalidateQueries({ queryKey: doctorAppointmentKeys.all });
      void queryClient.invalidateQueries({ queryKey: appointmentKeys.all });
    };
    const onNew = (n: NotificationNewPayload) => {
      setLatest(n);
      refreshNotifications();
      if (n.data?.appointmentId) refreshAppointments();
    };
    const onConnect = () => {
      refreshNotifications();
      refreshAppointments();
    };
    socket.on(SocketEvent.NOTIFICATION_NEW, onNew);
    socket.on('connect', onConnect);
    return () => {
      socket.off(SocketEvent.NOTIFICATION_NEW, onNew);
      socket.off('connect', onConnect);
    };
  }, [queryClient]);

  return latest;
}
