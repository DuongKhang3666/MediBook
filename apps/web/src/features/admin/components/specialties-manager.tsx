'use client';

import { specialtyInputSchema } from '@medibook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { describeError, FormError } from '@/features/auth/components/form-error';
import { adminApi } from '../api';
import { PageHeader, QueryState, Table } from './ui';

const KEY = ['admin', 'specialties'] as const;

function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function SpecialtiesManager() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: KEY, queryFn: adminApi.specialties });
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string>();
  const [rowError, setRowError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });

  const create = useMutation({
    mutationFn: () => adminApi.createSpecialty({ name, slug, description: description || null }),
    onSuccess: async () => {
      setName('');
      setSlug('');
      setDescription('');
      await refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      adminApi.updateSpecialty(id, { isActive }),
    onSuccess: refresh,
    onError: (e) => setRowError(describeError(e)),
  });
  const remove = useMutation({
    mutationFn: adminApi.deleteSpecialty,
    onSuccess: refresh,
    onError: (e) => setRowError(describeError(e)),
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Chuyên khoa" />
      <form
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 md:grid-cols-[1fr_1fr_2fr_auto] md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = specialtyInputSchema.safeParse({
            name,
            slug,
            description: description || null,
          });
          if (!parsed.success) {
            setFormError(parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ');
            return;
          }
          setFormError(undefined);
          create.mutate();
        }}
      >
        <FormField
          label="Tên"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSlug(slugify(e.target.value));
          }}
        />
        <FormField label="Slug" value={slug} onChange={(e) => setSlug(e.target.value)} />
        <FormField
          label="Mô tả"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <Button type="submit" loading={create.isPending}>
          Thêm
        </Button>
        {formError ? <p className="text-sm text-red-600 md:col-span-4">{formError}</p> : null}
        <div className="md:col-span-4">
          <FormError error={create.error} />
        </div>
      </form>

      {rowError ? (
        <p role="alert" className="text-sm text-red-600">
          {rowError}
        </p>
      ) : null}
      <QueryState pending={list.isPending} error={list.error} empty={list.data?.length === 0}>
        <Table head={['Tên', 'Slug', 'Bác sĩ', 'Trạng thái', '']}>
          {list.data?.map((s) => (
            <tr key={s.id}>
              <td className="px-3 py-2 font-medium">{s.name}</td>
              <td className="px-3 py-2 font-mono text-xs">{s.slug}</td>
              <td className="px-3 py-2 tabular-nums">{s.doctorCount}</td>
              <td className="px-3 py-2">{s.isActive ? 'Đang hiện' : 'Đã ẩn'}</td>
              <td className="space-x-2 px-3 py-2 text-right">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setRowError(null);
                    toggle.mutate({ id: s.id, isActive: !s.isActive });
                  }}
                >
                  {s.isActive ? 'Ẩn' : 'Hiện'}
                </Button>
                {s.doctorCount === 0 ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setRowError(null);
                      if (window.confirm(`Xoá chuyên khoa "${s.name}"?`)) remove.mutate(s.id);
                    }}
                  >
                    Xoá
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </Table>
      </QueryState>
    </div>
  );
}
