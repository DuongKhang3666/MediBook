import type { ReactNode } from 'react';
import { AppShell } from '@/features/auth/components/app-shell';

const NAV = [
  { href: '/doctor', label: 'Lịch khám' },
  { href: '/doctor/schedule', label: 'Lịch làm việc' },
  { href: '/doctor/account', label: 'Tài khoản' },
] as const;

export default function DoctorLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell roles={['DOCTOR']} nav={NAV}>
      {children}
    </AppShell>
  );
}
