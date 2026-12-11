'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { formatDateTime } from '@/lib/format';
import { adminApi } from '../api';
import { Filter, inputClass, PageHeader, Pager, QueryState, Table } from './ui';

const ACTIONS = [
  { value: '', label: 'Tất cả' },
  { value: 'record.', label: 'Hồ sơ y tế' },
  { value: 'appointment.', label: 'Lịch hẹn' },
  { value: 'payment.', label: 'Thanh toán' },
  { value: 'user.', label: 'Người dùng' },
  { value: 'doctor.', label: 'Bác sĩ' },
  { value: 'specialty.', label: 'Chuyên khoa' },
];
const PAGE_SIZE = 30;

export function AuditLogTable() {
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const query = { action: action || undefined, page, pageSize: PAGE_SIZE };
  const list = useQuery({
    queryKey: ['admin', 'audit', query],
    queryFn: () => adminApi.auditLogs(query),
    placeholderData: (prev) => prev,
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Nhật ký thao tác">
        <Filter label="Loại thao tác">
          <select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            className={inputClass}
          >
            {ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </Filter>
      </PageHeader>
      <QueryState pending={list.isPending} error={list.error} empty={list.data?.meta.total === 0}>
        <Table head={['Thời gian', 'Người thực hiện', 'Thao tác', 'Đối tượng', 'IP']}>
          {list.data?.data.map((l) => (
            <tr key={l.id}>
              <td className="px-3 py-2 text-xs">{formatDateTime(l.createdAt)}</td>
              <td className="px-3 py-2">
                {l.actor ? l.actor.fullName : <span className="text-slate-400">Hệ thống</span>}
              </td>
              <td className="px-3 py-2 font-mono text-xs">{l.action}</td>
              <td className="px-3 py-2 text-xs">
                {l.entity} <span className="font-mono text-slate-500">{l.entityId}</span>
              </td>
              <td className="px-3 py-2 font-mono text-xs">{l.ip ?? '—'}</td>
            </tr>
          ))}
        </Table>
        <Pager
          page={page}
          pageSize={PAGE_SIZE}
          total={list.data?.meta.total ?? 0}
          onPage={setPage}
        />
      </QueryState>
    </div>
  );
}
