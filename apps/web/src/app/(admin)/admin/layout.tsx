import type { ReactNode } from 'react';
import { AppShell } from '@/features/auth/components/app-shell';

const NAV = [
  { href: '/admin', label: 'Tổng quan' },
  { href: '/admin/appointments', label: 'Lịch hẹn' },
  { href: '/admin/payments', label: 'Giao dịch' },
  { href: '/admin/doctors', label: 'Bác sĩ' },
  { href: '/admin/specialties', label: 'Chuyên khoa' },
  { href: '/admin/users', label: 'Người dùng' },
  { href: '/admin/audit-logs', label: 'Nhật ký' },
] as const;

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell roles={['ADMIN']} nav={NAV}>
      {children}
    </AppShell>
  );
}
