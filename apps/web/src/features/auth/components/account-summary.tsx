'use client';

import { useAuth } from '../auth-provider';
import { ROLE_LABEL } from '../role-home';

export function AccountSummary({ title, note }: { title: string; note: string }) {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-1 text-slate-600">{note}</p>
      </div>
      <dl className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
        <Item label="Họ và tên" value={user.fullName} />
        <Item label="Email" value={user.email} />
        <Item label="Vai trò" value={ROLE_LABEL[user.role]} />
        <Item label="Số điện thoại" value={user.phone ?? 'Chưa cập nhật'} />
      </dl>
    </section>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 break-words font-medium">{value}</dd>
    </div>
  );
}
