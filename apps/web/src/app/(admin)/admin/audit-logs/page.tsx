import type { Metadata } from 'next';
import { AuditLogTable } from '@/features/admin/components/audit-log-table';

export const metadata: Metadata = { title: 'Nhật ký thao tác' };

export default function Page() {
  return <AuditLogTable />;
}
