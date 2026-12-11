'use client';

import type { Role } from '@medibook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/auth-provider';
import { describeError } from '@/features/auth/components/form-error';
import { formatDateTime } from '@/lib/format';
import { adminApi } from '../api';
import { Filter, inputClass, PageHeader, Pager, QueryState, Table } from './ui';

const ROLE_LABEL: Record<Role, string> = {
  PATIENT: 'Bệnh nhân',
  DOCTOR: 'Bác sĩ',
  ADMIN: 'Quản trị',
};
const PAGE_SIZE = 20;

export function UsersTable() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const query = { q: q || undefined, role: role || undefined, page, pageSize: PAGE_SIZE };
  const list = useQuery({
    queryKey: ['admin', 'users', query],
    queryFn: () => adminApi.users(query),
    placeholderData: (prev) => prev,
  });
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      adminApi.setUserActive(id, isActive),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'users'] }),
    onError: (e) => setError(describeError(e)),
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Người dùng">
        <div className="flex flex-wrap gap-3">
          <Filter label="Tìm kiếm">
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Tên, email, SĐT"
              className={inputClass}
            />
          </Filter>
          <Filter label="Vai trò">
            <select
              value={role}
              onChange={(e) => {
                setRole(e.target.value as Role | '');
                setPage(1);
              }}
              className={inputClass}
            >
              <option value="">Tất cả</option>
              {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          </Filter>
        </div>
      </PageHeader>
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <QueryState pending={list.isPending} error={list.error} empty={list.data?.meta.total === 0}>
        <Table head={['Người dùng', 'Vai trò', 'Đăng nhập gần nhất', 'Trạng thái', '']}>
          {list.data?.data.map((u) => (
            <tr key={u.id}>
              <td className="px-3 py-2">
                <p className="font-medium">{u.fullName}</p>
                <p className="text-xs text-slate-500">
                  {u.email}
                  {u.emailVerified ? '' : ' · chưa xác thực'}
                </p>
              </td>
              <td className="px-3 py-2">{ROLE_LABEL[u.role]}</td>
              <td className="px-3 py-2 text-xs">
                {u.lastLoginAt ? formatDateTime(u.lastLoginAt) : '—'}
              </td>
              <td className="px-3 py-2">{u.isActive ? 'Hoạt động' : 'Đã khoá'}</td>
              <td className="px-3 py-2 text-right">
                {u.id !== me?.id ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setError(null);
                      if (
                        u.isActive &&
                        !window.confirm(
                          `Khoá tài khoản ${u.email}? Người dùng sẽ bị đăng xuất khỏi mọi thiết bị.`,
                        )
                      )
                        return;
                      toggle.mutate({ id: u.id, isActive: !u.isActive });
                    }}
                  >
                    {u.isActive ? 'Khoá' : 'Mở khoá'}
                  </Button>
                ) : null}
              </td>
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
