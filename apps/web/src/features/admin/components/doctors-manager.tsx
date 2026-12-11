'use client';

import { type AdminDoctor, adminDoctorCreateSchema, SLOT_DURATIONS } from '@medibook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { describeError, FormError } from '@/features/auth/components/form-error';
import { formatVnd } from '@/lib/format';
import { adminApi } from '../api';
import { Filter, inputClass, PageHeader, Pager, QueryState, Table } from './ui';

const PAGE_SIZE = 20;

export function DoctorsManager() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminDoctor | 'new' | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const query = { q: q || undefined, page, pageSize: PAGE_SIZE };
  const list = useQuery({
    queryKey: ['admin', 'doctors', query],
    queryFn: () => adminApi.doctors(query),
    placeholderData: (prev) => prev,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'doctors'] });
  const invite = useMutation({
    mutationFn: adminApi.resendInvite,
    onSuccess: () => setRowError('Đã gửi lại email mời.'),
    onError: (e) => setRowError(describeError(e)),
  });

  return (
    <div className="space-y-6">
      <PageHeader title="Bác sĩ">
        <div className="flex items-end gap-3">
          <Filter label="Tìm theo tên hoặc email">
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              className={inputClass}
            />
          </Filter>
          <Button onClick={() => setEditing('new')}>Thêm bác sĩ</Button>
        </div>
      </PageHeader>
      {rowError ? (
        <p role="status" className="text-sm text-slate-700">
          {rowError}
        </p>
      ) : null}
      <QueryState pending={list.isPending} error={list.error} empty={list.data?.meta.total === 0}>
        <Table head={['Bác sĩ', 'Chuyên khoa', 'Phí khám', 'Trạng thái', '']}>
          {list.data?.data.map((d) => (
            <tr key={d.id}>
              <td className="px-3 py-2">
                <p className="font-medium">
                  {d.title} {d.fullName}
                </p>
                <p className="text-xs text-slate-500">{d.email}</p>
              </td>
              <td className="px-3 py-2">{d.specialty.name}</td>
              <td className="px-3 py-2 tabular-nums">{formatVnd(d.consultationFee)}</td>
              <td className="px-3 py-2 text-xs">
                {!d.isActive
                  ? 'Đã khoá'
                  : !d.hasPassword
                    ? 'Chờ nhận lời mời'
                    : d.isAcceptingBookings
                      ? 'Đang nhận lịch'
                      : 'Ngừng nhận lịch'}
              </td>
              <td className="space-x-2 px-3 py-2 text-right">
                {!d.hasPassword && d.isActive ? (
                  <Button variant="secondary" onClick={() => invite.mutate(d.id)}>
                    Gửi lại lời mời
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => setEditing(d)}>
                  Sửa
                </Button>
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
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Thêm bác sĩ' : 'Sửa bác sĩ'}
      >
        {editing ? (
          <DoctorForm
            doctor={editing === 'new' ? null : editing}
            onDone={async () => {
              setEditing(null);
              await refresh();
            }}
          />
        ) : null}
      </Dialog>
    </div>
  );
}

function DoctorForm({
  doctor,
  onDone,
}: {
  doctor: AdminDoctor | null;
  onDone: () => Promise<void>;
}) {
  const specialties = useQuery({
    queryKey: ['admin', 'specialties'],
    queryFn: adminApi.specialties,
  });
  const [form, setForm] = useState({
    email: doctor?.email ?? '',
    fullName: doctor?.fullName ?? '',
    phone: doctor?.phone ?? '',
    title: doctor?.title ?? 'BS',
    specialtyId: doctor?.specialty.id ?? '',
    yearsOfExperience: doctor?.yearsOfExperience ?? 0,
    consultationFee: doctor?.consultationFee ?? 200_000,
    slotDurationMin: doctor?.slotDurationMin ?? 30,
    isAcceptingBookings: doctor?.isAcceptingBookings ?? true,
    isActive: doctor?.isActive ?? true,
  });
  const [error, setError] = useState<string>();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm({ ...form, [k]: v });
  const save = useMutation({
    mutationFn: () =>
      doctor
        ? adminApi.updateDoctor(doctor.id, {
            fullName: form.fullName,
            phone: form.phone || null,
            title: form.title,
            specialtyId: form.specialtyId,
            yearsOfExperience: form.yearsOfExperience,
            consultationFee: form.consultationFee,
            slotDurationMin: form.slotDurationMin,
            isAcceptingBookings: form.isAcceptingBookings,
            isActive: form.isActive,
          })
        : adminApi.createDoctor({
            email: form.email,
            fullName: form.fullName,
            ...(form.phone ? { phone: form.phone } : {}),
            title: form.title,
            specialtyId: form.specialtyId,
            yearsOfExperience: form.yearsOfExperience,
            consultationFee: form.consultationFee,
            slotDurationMin: form.slotDurationMin,
          }),
    onSuccess: onDone,
  });

  return (
    <form
      className="max-h-[70vh] space-y-3 overflow-y-auto"
      onSubmit={(e) => {
        e.preventDefault();
        if (!doctor) {
          const parsed = adminDoctorCreateSchema.safeParse({
            ...form,
            phone: form.phone || undefined,
          });
          if (!parsed.success) {
            setError(parsed.error.issues[0]?.message ?? 'Dữ liệu không hợp lệ');
            return;
          }
        }
        setError(undefined);
        save.mutate();
      }}
    >
      {doctor ? null : (
        <FormField
          label="Email"
          type="email"
          value={form.email}
          onChange={(e) => set('email', e.target.value)}
          hint="Hệ thống gửi email mời đặt mật khẩu tới địa chỉ này."
        />
      )}
      <FormField
        label="Họ tên"
        value={form.fullName}
        onChange={(e) => set('fullName', e.target.value)}
      />
      <div className="grid grid-cols-2 gap-3">
        <FormField
          label="Học hàm/học vị"
          value={form.title}
          onChange={(e) => set('title', e.target.value)}
        />
        <FormField
          label="Số điện thoại"
          value={form.phone}
          onChange={(e) => set('phone', e.target.value)}
        />
      </div>
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium text-slate-700">Chuyên khoa</span>
        <select
          value={form.specialtyId}
          onChange={(e) => set('specialtyId', e.target.value)}
          className={`${inputClass} w-full`}
        >
          <option value="">Chọn chuyên khoa</option>
          {specialties.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-3 gap-3">
        <FormField
          label="Số năm kinh nghiệm"
          type="number"
          min={0}
          value={form.yearsOfExperience}
          onChange={(e) => set('yearsOfExperience', Number(e.target.value))}
        />
        <FormField
          label="Phí khám (đ)"
          type="number"
          min={0}
          step={1000}
          value={form.consultationFee}
          onChange={(e) => set('consultationFee', Number(e.target.value))}
        />
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium text-slate-700">Thời lượng (phút)</span>
          <select
            value={form.slotDurationMin}
            onChange={(e) => set('slotDurationMin', Number(e.target.value))}
            className={`${inputClass} w-full`}
          >
            {SLOT_DURATIONS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      </div>
      {doctor ? (
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={form.isAcceptingBookings}
              onChange={(e) => set('isAcceptingBookings', e.target.checked)}
            />
            Nhận lịch mới
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!form.isActive}
              onChange={(e) => set('isActive', !e.target.checked)}
            />
            Khoá tài khoản (ngừng nhận lịch, đăng xuất mọi thiết bị)
          </label>
        </div>
      ) : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <FormError error={save.error} />
      <div className="flex justify-end">
        <Button type="submit" loading={save.isPending}>
          {doctor ? 'Lưu' : 'Tạo và gửi lời mời'}
        </Button>
      </div>
    </form>
  );
}
