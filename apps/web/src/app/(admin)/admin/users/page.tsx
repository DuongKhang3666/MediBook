import type { Metadata } from 'next';
import { UsersTable } from '@/features/admin/components/users-table';

export const metadata: Metadata = { title: 'Người dùng' };

export default function Page() {
  return <UsersTable />;
}
