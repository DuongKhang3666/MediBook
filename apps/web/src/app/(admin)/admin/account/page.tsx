import type { Metadata } from 'next';
import { AccountPage } from '@/features/account/components/account-page';

export const metadata: Metadata = { title: 'Tài khoản' };

export default function AccountRoute() {
  return <AccountPage title="Tài khoản" />;
}
