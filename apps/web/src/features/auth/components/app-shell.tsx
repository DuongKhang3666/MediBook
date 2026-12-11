'use client';

import type { Role } from '@medibook/shared';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { Avatar } from '@/features/catalog/components/doctor-card';
import { NotificationBell } from '@/features/notifications/components/notification-bell';
import { useAuth } from '../auth-provider';
import { ROLE_LABEL } from '../role-home';
import { EmailVerificationBanner } from './email-verification-banner';
import { RoleGate } from './role-gate';

export interface NavItem {
  href: string;
  label: string;
}

const NOTIFICATIONS_PATH: Record<Role, string> = {
  PATIENT: '/me/notifications',
  DOCTOR: '/doctor/notifications',
  ADMIN: '/admin/notifications',
};

const ACCOUNT_PATH: Record<Role, string> = {
  PATIENT: '/me/profile',
  DOCTOR: '/doctor/account',
  ADMIN: '/admin/account',
};

/** Signed-in layout shared by the patient, doctor and admin areas. */
export function AppShell({
  roles,
  nav,
  children,
}: {
  roles: readonly Role[];
  nav: readonly NavItem[];
  children: ReactNode;
}) {
  return (
    <RoleGate roles={roles}>
      <div className="min-h-screen">
        <ShellHeader nav={nav} />
        <EmailVerificationBanner />
        <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">{children}</main>
      </div>
    </RoleGate>
  );
}

function ShellHeader({ nav }: { nav: readonly NavItem[] }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    // RoleGate sends the now signed-out user to /login.
    await logout().catch(() => setLoggingOut(false));
  };

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
        <Link href="/" className="font-bold text-brand-600">
          MediBook
        </Link>
        <nav
          aria-label="Điều hướng chính"
          className="order-3 flex w-full flex-wrap gap-x-4 gap-y-1 text-sm sm:order-none sm:w-auto"
        >
          {nav.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={
                  active ? 'font-medium text-brand-700' : 'text-slate-600 hover:text-slate-900'
                }
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          {user ? <NotificationBell href={NOTIFICATIONS_PATH[user.role]} /> : null}
          {user ? (
            <Link
              href={ACCOUNT_PATH[user.role]}
              aria-current={pathname === ACCOUNT_PATH[user.role] ? 'page' : undefined}
              title="Tài khoản"
              className="flex items-center gap-2 text-slate-600 hover:text-slate-900"
            >
              <Avatar name={user.fullName} url={user.avatarUrl} size={28} />
              <span className="hidden sm:inline">
                {user.fullName} · <span className="text-slate-400">{ROLE_LABEL[user.role]}</span>
              </span>
              <span className="sr-only sm:hidden">Tài khoản</span>
            </Link>
          ) : null}
          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Đăng xuất
          </button>
        </div>
      </div>
    </header>
  );
}
