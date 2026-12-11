import type { ReactNode } from 'react';
import { AppShell } from '@/features/auth/components/app-shell';

const NAV = [
  { href: '/doctors', label: 'Đặt lịch' },
  { href: '/me/appointments', label: 'Lịch hẹn' },
  { href: '/me/records', label: 'Hồ sơ khám' },
  { href: '/me/profile', label: 'Tài khoản' },
] as const;

export default function PatientLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell roles={['PATIENT']} nav={NAV}>
      {children}
    </AppShell>
  );
}
