'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  BLOOD_TYPES,
  type PatientProfile,
  updatePatientProfileSchema,
  type UpdatePatientProfile,
  type UpdatePatientProfileInput,
} from '@medibook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { TextareaField } from '@/components/ui/textarea-field';
import { FormError } from '@/features/auth/components/form-error';
import { accountApi, accountKeys } from '../api';
import { SavedNotice } from './account-section';

const GENDER_LABEL = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác' } as const;

/** Form fields are strings; empty means "not provided" (the shared schema turns it into null). */
function toFormValues(p: PatientProfile): UpdatePatientProfileInput {
  return {
    dateOfBirth: p.dateOfBirth ?? '',
    gender: p.gender ?? '',
    address: p.address ?? '',
    insuranceNumber: p.insuranceNumber ?? '',
    bloodType: p.bloodType ?? '',
    allergies: p.allergies ?? '',
    emergencyContact: p.emergencyContact ?? '',
  } as UpdatePatientProfileInput;
}

export function HealthProfileSection() {
  const query = useQuery({
    queryKey: accountKeys.patientProfile,
    queryFn: accountApi.patientProfile,
  });
  if (query.isPending) {
    return <p className="text-sm text-slate-500">Đang tải thông tin sức khoẻ…</p>;
  }
  if (query.isError) return <FormError error={query.error} />;
  return <HealthProfileForm profile={query.data} />;
}

function HealthProfileForm({ profile }: { profile: PatientProfile }) {
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<UpdatePatientProfileInput, unknown, UpdatePatientProfile>({
    resolver: zodResolver(updatePatientProfileSchema),
    defaultValues: toFormValues(profile),
  });
  const save = useMutation({
    mutationFn: accountApi.updatePatientProfile,
    onSuccess: (next) => {
      queryClient.setQueryData(accountKeys.patientProfile, next);
      reset(toFormValues(next));
      setSaved('Đã lưu thông tin sức khoẻ.');
    },
  });

  const onSubmit = handleSubmit((values) => {
    setSaved(null);
    save.mutate(values);
  });

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-4">
      <FormError error={save.error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Ngày sinh"
          type="date"
          autoComplete="bday"
          error={errors.dateOfBirth?.message}
          {...register('dateOfBirth')}
        />
        <SelectField label="Giới tính" error={errors.gender?.message} {...register('gender')}>
          <option value="">Không muốn cho biết</option>
          {Object.entries(GENDER_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <FormField
          label="Số thẻ BHYT"
          autoComplete="off"
          hint="15 ký tự in trên thẻ (VD: DN4797915456789) hoặc mã số BHXH 10 số."
          error={errors.insuranceNumber?.message}
          {...register('insuranceNumber')}
        />
        <SelectField label="Nhóm máu" error={errors.bloodType?.message} {...register('bloodType')}>
          <option value="">Chưa rõ</option>
          {BLOOD_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </SelectField>
      </div>
      <FormField
        label="Địa chỉ"
        autoComplete="street-address"
        error={errors.address?.message}
        {...register('address')}
      />
      <TextareaField
        label="Dị ứng"
        rows={2}
        hint="Thuốc, thức ăn… Bác sĩ khám cho bạn sẽ thấy mục này."
        error={errors.allergies?.message}
        {...register('allergies')}
      />
      <FormField
        label="Người liên hệ khẩn cấp"
        hint="Họ tên, quan hệ và số điện thoại."
        error={errors.emergencyContact?.message}
        {...register('emergencyContact')}
      />
      <div className="flex items-center gap-4">
        <Button type="submit" loading={save.isPending} disabled={!isDirty || save.isPending}>
          Lưu thông tin sức khoẻ
        </Button>
        <SavedNotice message={saved} />
      </div>
    </form>
  );
}

function SelectField({
  label,
  error,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  error?: string;
  ref?: React.Ref<HTMLSelectElement>;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm shadow-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        {...props}
      >
        {children}
      </select>
      {error ? (
        <p id={`${id}-error`} className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}
