import type { Notification, PaginationMeta, UnreadCount } from '@medibook/shared';
import { apiFetch, apiFetchEnvelope } from '@/lib/api-client';

export const notificationKeys = {
  all: ['notifications'] as const,
  list: (unread: boolean) => ['notifications', 'list', { unread }] as const,
  unreadCount: ['notifications', 'unread-count'] as const,
};

export const notificationsApi = {
  list: (params: { unread: boolean; page: number }) =>
    apiFetchEnvelope<{ data: Notification[]; meta: PaginationMeta }>(
      `/notifications?unread=${params.unread}&page=${params.page}&pageSize=20`,
    ),
  unreadCount: async () => (await apiFetch<UnreadCount>('/notifications/unread-count')).count,
  markRead: (id: string) =>
    apiFetch<Notification>(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  markAllRead: () => apiFetch<void>('/notifications/read-all', { method: 'PATCH' }),
};
