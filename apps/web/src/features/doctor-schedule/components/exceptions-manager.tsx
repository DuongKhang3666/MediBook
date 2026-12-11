'use client';

import { type ScheduleExceptionCreateInput, scheduleExceptionCreateSchema } from '@medibook/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { describeError } from '@/features/auth/components/form-error';
import { clinicToday, formatClinicDate } from '@/lib/format';
import { doctorScheduleApi, doctorScheduleKeys } from '../api/doctor-schedule-api';

/** Empty time inputs mean "whole day": send them as absent, not "". */
function clean(input: ScheduleExceptionCreateInput): ScheduleExceptionCreateInput {
  return {
    date: input.date,
    ...(input.startTime ? { startTime: input.startTime } : {}),
    ...(input.endTime ? { endTime: input.endTime } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
  };
}

export function ExceptionsManager() {
  const queryClient = useQueryClient();
  const exceptions = useQuery({
    queryKey: doctorScheduleKeys.exceptions,
    queryFn: doctorScheduleApi.exceptions,
  });
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: doctorScheduleKeys.exceptions });

  const form = useForm<ScheduleExceptionCreateInput>({
    resolver: zodResolver(scheduleExceptionCreateSchema),
    defaultValues: { date: '', startTime: undefined, endTime: undefined, reason: '' },
  });
  const add = useMutation({
    mutationFn: (input: ScheduleExceptionCreateInput) =>
      doctorScheduleApi.addException(clean(input)),
    onSuccess: () => {
      form.reset();
      void invalidate();
    },
    onError: (err) => form.setError('root', { message: describeError(err) }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => doctorScheduleApi.removeException(id),
    onSuccess: invalidate,
  });

  const { errors } = form.formState;
  const blankToUndefined = (v: unknown) => (v === '' ? undefined : v);

  return (
    <section
      aria-labelledby="exceptions-heading"
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
    >
      <div>
        <h2 id="exceptions-heading" className="text-lg font-semibold">
          Ngày nghỉ
        </h2>
        <p className="text-sm text-slate-600">Để trống giờ nếu nghỉ cả ngày.</p>
      </div>
      <form
        noValidate
        onSubmit={form.handleSubmit((v) => add.mutate(v))}
        className="grid gap-3 sm:grid-cols-[1fr_auto_auto_1fr_auto] sm:items-start"
      >
        <FormField
          label="Ngày"
          type="date"
          min={clinicToday()}
          error={errors.date?.message}
          {...form.register('date')}
        />
        <FormField
          label="Từ"
          type="time"
          error={errors.startTime?.message}
          {...form.register('startTime', { setValueAs: blankToUndefined })}
        />
        <FormField
          label="Đến"
          type="time"
          error={errors.endTime?.message}
          {...form.register('endTime', { setValueAs: blankToUndefined })}
        />
        <FormField label="Lý do (không bắt buộc)" maxLength={200} {...form.register('reason')} />
        <Button type="submit" loading={add.isPending} className="sm:mt-7">
          Thêm
        </Button>
        {errors.root ? (
          <p role="alert" className="text-sm text-red-600 sm:col-span-5">
            {errors.root.message}
          </p>
        ) : null}
      </form>

      {exceptions.isPending ? (
        <div className="h-12 animate-pulse rounded-lg bg-slate-100" />
      ) : exceptions.isError ? (
        <p role="alert" className="text-sm text-red-600">
          {describeError(exceptions.error)}
        </p>
      ) : exceptions.data.length === 0 ? (
        <p className="text-sm text-slate-500">Chưa có ngày nghỉ sắp tới.</p>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {exceptions.data.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                <span className="font-medium capitalize">{formatClinicDate(e.date)}</span>
                <span className="text-slate-600">
                  {' · '}
                  {e.startTime ? `${e.startTime}–${e.endTime}` : 'Cả ngày'}
                  {e.reason ? ` · ${e.reason}` : ''}
                </span>
              </span>
              <button
                type="button"
                onClick={() => remove.mutate(e.id)}
                disabled={remove.isPending}
                className="rounded px-2 py-1 text-slate-500 hover:bg-red-50 hover:text-red-600"
              >
                Xoá
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
