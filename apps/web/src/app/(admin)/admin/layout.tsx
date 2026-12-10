import type { ReactNode } from 'react';
import { AppShell } from '@/features/auth/components/app-shell';

const NAV = [
  { href: '/admin', label: 'Tổng quan' },
  { href: '/admin/doctors', label: 'Bác sĩ' },
  { href: '/admin/users', label: 'Người dùng' },
] as const;

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell roles={['ADMIN']} nav={NAV}>
      {children}
    </AppShell>
  );
}
