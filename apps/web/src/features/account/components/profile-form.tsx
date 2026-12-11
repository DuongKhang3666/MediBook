'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { type AuthUser, updateMeSchema } from '@medibook/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { useAuth } from '@/features/auth/auth-provider';
import { FormError } from '@/features/auth/components/form-error';
import { ROLE_LABEL } from '@/features/auth/role-home';
import { accountApi } from '../api';
import { SavedNotice } from './account-section';

/** The edit form always sends a name; the phone may be emptied (= removed). */
const profileFormSchema = updateMeSchema.required({ fullName: true });
type FormInput = z.input<typeof profileFormSchema>;
type FormOutput = z.output<typeof profileFormSchema>;

export function ProfileForm({ user }: { user: AuthUser }) {
  const { updateUser } = useAuth();
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: { fullName: user.fullName, phone: user.phone ?? '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    setSaved(null);
    try {
      const next = await accountApi.updateMe(values);
      updateUser(next);
      reset({ fullName: next.fullName, phone: next.phone ?? '' });
      setSaved('Đã lưu thông tin tài khoản.');
    } catch (err) {
      setSubmitError(err);
    }
  });

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-4">
      <FormError error={submitError} />
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs uppercase tracking-wide text-slate-500">Email</dt>
          <dd className="mt-1 break-words font-medium">{user.email}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-slate-500">Vai trò</dt>
          <dd className="mt-1 font-medium">{ROLE_LABEL[user.role]}</dd>
        </div>
      </dl>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Họ và tên"
          autoComplete="name"
          error={errors.fullName?.message}
          {...register('fullName')}
        />
        <FormField
          label="Số điện thoại"
          type="tel"
          autoComplete="tel"
          hint="Để trống nếu không muốn lưu."
          error={errors.phone?.message}
          {...register('phone')}
        />
      </div>
      <div className="flex items-center gap-4">
        <Button type="submit" loading={isSubmitting} disabled={!isDirty || isSubmitting}>
          Lưu thay đổi
        </Button>
        <SavedNotice message={saved} />
      </div>
    </form>
  );
}
