'use client';

import {
  type DoctorDetail,
  type DoctorProfileUpdateInput,
  doctorProfileUpdateSchema,
  SLOT_DURATIONS,
} from '@medibook/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { describeError } from '@/features/auth/components/form-error';
import { ScheduleConflictList, scheduleConflictsOf } from './schedule-conflict-list';
import { doctorScheduleApi, doctorScheduleKeys } from '../api/doctor-schedule-api';

export function ProfileSettingsForm() {
  const profile = useQuery({
    queryKey: doctorScheduleKeys.profile,
    queryFn: doctorScheduleApi.profile,
  });
  if (profile.isPending) return <div className="h-48 animate-pulse rounded-xl bg-slate-100" />;
  if (profile.isError)
    return (
      <p role="alert" className="text-sm text-red-600">
        {describeError(profile.error)}
      </p>
    );
  return <Form profile={profile.data} />;
}

function Form({ profile }: { profile: DoctorDetail }) {
  const queryClient = useQueryClient();
  const form = useForm<DoctorProfileUpdateInput>({
    resolver: zodResolver(doctorProfileUpdateSchema),
    defaultValues: {
      bio: profile.bio,
      consultationFee: profile.consultationFee,
      slotDurationMin: profile.slotDurationMin,
      isAcceptingBookings: profile.isAcceptingBookings,
    },
  });
  const save = useMutation({
    mutationFn: (input: DoctorProfileUpdateInput) => doctorScheduleApi.updateProfile(input),
    onSuccess: (data) => queryClient.setQueryData(doctorScheduleKeys.profile, data),
    onError: (err) => form.setError('root', { message: describeError(err) }),
  });
  const { errors } = form.formState;
  const conflicts = save.isError ? scheduleConflictsOf(save.error) : null;

  return (
    <section
      aria-labelledby="profile-heading"
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
    >
      <h2 id="profile-heading" className="text-lg font-semibold">
        Thông tin khám
      </h2>
      <form noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label="Phí khám (VNĐ)"
            type="number"
            min={0}
            step={1000}
            error={errors.consultationFee?.message}
            {...form.register('consultationFee', { valueAsNumber: true })}
          />
          <div className="space-y-1.5">
            <label htmlFor="slot-duration" className="block text-sm font-medium text-slate-700">
              Thời lượng mỗi lượt khám
            </label>
            <select
              id="slot-duration"
              className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
              {...form.register('slotDurationMin', { valueAsNumber: true })}
            >
              {SLOT_DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {m} phút
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="bio" className="block text-sm font-medium text-slate-700">
            Giới thiệu
          </label>
          <textarea
            id="bio"
            rows={4}
            maxLength={2000}
            className="block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            {...form.register('bio', { setValueAs: (v: string) => (v.trim() === '' ? null : v) })}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" {...form.register('isAcceptingBookings')} />
          Đang nhận lịch khám mới
        </label>
        {conflicts ? <ScheduleConflictList conflicts={conflicts} /> : null}
        <div className="flex items-center gap-3">
          <Button type="submit" loading={save.isPending}>
            Lưu thông tin
          </Button>
          <p aria-live="polite" className="text-sm">
            {errors.root ? (
              <span className="text-red-600">{errors.root.message}</span>
            ) : save.isSuccess ? (
              <span className="text-green-700">Đã lưu.</span>
            ) : null}
          </p>
        </div>
      </form>
    </section>
  );
}
