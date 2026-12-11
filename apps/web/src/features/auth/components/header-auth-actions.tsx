'use client';

import Link from 'next/link';
import { Avatar } from '@/features/catalog/components/doctor-card';
import { NotificationBell } from '@/features/notifications/components/notification-bell';
import { useAuth } from '../auth-provider';
import { NOTIFICATIONS_PATH, ROLE_HOME, ROLE_LABEL } from '../role-home';

/** Right side of the public header: sign-in links for guests, the user's area for members. */
export function HeaderAuthActions() {
  const { status, user } = useAuth();

  // Same width as the guest links, so the header does not jump once the session is restored.
  if (status === 'loading') {
    return <div aria-hidden className="h-8 w-36 animate-pulse rounded-lg bg-slate-100" />;
  }

  if (!user) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <Link
          href="/login"
          className="rounded-lg px-3 py-1.5 text-slate-700 hover:bg-slate-100 hover:text-slate-900"
        >
          Đăng nhập
        </Link>
        <Link
          href="/register"
          className="rounded-lg bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700"
        >
          Đăng ký
        </Link>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 text-sm">
      <NotificationBell href={NOTIFICATIONS_PATH[user.role]} />
      <Link
        href={ROLE_HOME[user.role]}
        title="Khu vực của tôi"
        className="flex items-center gap-2 text-slate-600 hover:text-slate-900"
      >
        <Avatar name={user.fullName} url={user.avatarUrl} size={28} />
        <span className="hidden sm:inline">
          {user.fullName} · <span className="text-slate-400">{ROLE_LABEL[user.role]}</span>
        </span>
        <span className="sr-only sm:hidden">Khu vực của tôi</span>
      </Link>
    </div>
  );
}
