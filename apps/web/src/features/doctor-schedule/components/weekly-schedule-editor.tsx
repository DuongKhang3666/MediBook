'use client';

import { type WeeklyShift, weeklyScheduleSchema } from '@medibook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';
import { WEEKDAY_LABELS } from '@/lib/format';
import { doctorScheduleApi, doctorScheduleKeys } from '../api/doctor-schedule-api';
import { ScheduleConflictList, scheduleConflictsOf } from './schedule-conflict-list';

/** Monday first, the way Vietnamese calendars show a week. */
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

type Row = WeeklyShift & { key: number };
let nextKey = 0;
const withKeys = (shifts: WeeklyShift[]): Row[] => shifts.map((s) => ({ ...s, key: nextKey++ }));

export function WeeklyScheduleEditor() {
  const weekly = useQuery({
    queryKey: doctorScheduleKeys.weekly,
    queryFn: doctorScheduleApi.weekly,
  });
  if (weekly.isPending) return <div className="h-64 animate-pulse rounded-xl bg-slate-100" />;
  if (weekly.isError)
    return (
      <p role="alert" className="text-sm text-red-600">
        {describeError(weekly.error)}
      </p>
    );
  // The draft is seeded once; saving replaces it with what the server stored.
  return <Editor initial={weekly.data} />;
}

function Editor({ initial }: { initial: WeeklyShift[] }) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Row[]>(() => withKeys(initial));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: (shifts: WeeklyShift[]) => doctorScheduleApi.saveWeekly(shifts),
    onSuccess: (shifts) => {
      queryClient.setQueryData(doctorScheduleKeys.weekly, shifts);
      setRows(withKeys(shifts));
      setSaved(true);
    },
    onError: (err) => setError(describeError(err)),
  });
  const conflicts = save.isError ? scheduleConflictsOf(save.error) : null;

  const update = (key: number, patch: Partial<WeeklyShift>) => {
    setSaved(false);
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const add = (dayOfWeek: number) => {
    setSaved(false);
    const last = rows.filter((r) => r.dayOfWeek === dayOfWeek).at(-1);
    const shift = last
      ? { startTime: '13:30', endTime: '17:00' }
      : { startTime: '08:00', endTime: '11:30' };
    setRows((rs) => [...rs, { dayOfWeek, ...shift, key: nextKey++ }]);
  };
  const remove = (key: number) => {
    setSaved(false);
    setRows((rs) => rs.filter((r) => r.key !== key));
  };

  const submit = () => {
    setError(null);
    const shifts = rows.map(({ dayOfWeek, startTime, endTime }) => ({
      dayOfWeek,
      startTime,
      endTime,
    }));
    const parsed = weeklyScheduleSchema.safeParse({ shifts });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Lịch chưa hợp lệ');
      return;
    }
    save.mutate(parsed.data.shifts);
  };

  return (
    <section
      aria-labelledby="weekly-heading"
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-5"
    >
      <div>
        <h2 id="weekly-heading" className="text-lg font-semibold">
          Lịch mẫu theo tuần
        </h2>
        <p className="text-sm text-slate-600">
          Khi lưu, các khung giờ còn trống trong 30 ngày tới sẽ được tạo lại theo lịch mới. Lịch đã
          có bệnh nhân đặt được giữ nguyên.
        </p>
      </div>
      <ul className="divide-y divide-slate-100">
        {DAY_ORDER.map((day) => {
          const dayRows = rows
            .filter((r) => r.dayOfWeek === day)
            .sort((a, b) => a.startTime.localeCompare(b.startTime));
          return (
            <li key={day} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start">
              <span className="w-24 shrink-0 pt-2 text-sm font-medium">{WEEKDAY_LABELS[day]}</span>
              <div className="flex flex-1 flex-col gap-2">
                {dayRows.length === 0 ? (
                  <span className="pt-2 text-sm text-slate-400">Nghỉ</span>
                ) : null}
                {dayRows.map((r) => (
                  <div key={r.key} className="flex items-center gap-2 text-sm">
                    <input
                      type="time"
                      aria-label={`${WEEKDAY_LABELS[day]}: giờ bắt đầu`}
                      value={r.startTime}
                      step={300}
                      onChange={(e) => update(r.key, { startTime: e.target.value })}
                      className="rounded-lg border border-slate-300 px-2 py-1.5"
                    />
                    <span aria-hidden>–</span>
                    <input
                      type="time"
                      aria-label={`${WEEKDAY_LABELS[day]}: giờ kết thúc`}
                      value={r.endTime}
                      step={300}
                      onChange={(e) => update(r.key, { endTime: e.target.value })}
                      className="rounded-lg border border-slate-300 px-2 py-1.5"
                    />
                    <button
                      type="button"
                      onClick={() => remove(r.key)}
                      className="rounded px-2 py-1 text-slate-500 hover:bg-red-50 hover:text-red-600"
                      aria-label={`Xoá ca ${r.startTime}–${r.endTime} ${WEEKDAY_LABELS[day]}`}
                    >
                      Xoá
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => add(day)}
                className="self-start rounded-lg px-2 py-1.5 text-sm font-medium text-brand-600 hover:bg-brand-50"
              >
                + Thêm ca
              </button>
            </li>
          );
        })}
      </ul>
      {conflicts ? <ScheduleConflictList conflicts={conflicts} /> : null}
      <div className="flex items-center gap-3">
        <Button onClick={submit} loading={save.isPending}>
          Lưu lịch
        </Button>
        <p aria-live="polite" className="text-sm">
          {error ? (
            <span className="text-red-600">{error}</span>
          ) : saved ? (
            <span className="text-green-700">Đã lưu.</span>
          ) : null}
        </p>
      </div>
    </section>
  );
}
