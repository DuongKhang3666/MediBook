'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { notificationKeys, notificationsApi } from '../api';
import { useLiveNotifications } from '../use-live-notifications';

/** Header bell with the unread count; new arrivals are announced to screen readers. */
export function NotificationBell({ href }: { href: string }) {
  const latest = useLiveNotifications();
  const unread = useQuery({
    queryKey: notificationKeys.unreadCount,
    queryFn: notificationsApi.unreadCount,
    staleTime: 60_000,
  });
  const count = unread.data ?? 0;
  const label = count > 0 ? `Thông báo, ${count} chưa đọc` : 'Thông báo';

  return (
    <>
      <Link
        href={href}
        aria-label={label}
        title={label}
        className="relative rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {count > 0 ? (
          <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-600 px-1 text-center text-[11px] font-semibold leading-5 text-white">
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </Link>
      <span role="status" aria-live="polite" className="sr-only">
        {latest ? `Thông báo mới: ${latest.title}` : ''}
      </span>
    </>
  );
}
