import type { Metadata } from 'next';
import { AccountSummary } from '@/features/auth/components/account-summary';

export const metadata: Metadata = { title: 'Tài khoản' };

export default function PatientProfilePage() {
  return <AccountSummary title="Tài khoản của tôi" note="Thông tin đăng nhập và liên hệ." />;
}
