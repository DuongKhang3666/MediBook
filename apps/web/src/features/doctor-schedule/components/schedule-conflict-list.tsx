import { ErrorCode, type ScheduleConflict, scheduleConflictDetailsSchema } from '@medibook/shared';
import { ApiError } from '@/lib/api-client';
import { formatDateTime, formatTime } from '@/lib/format';

/** The visits of a 409 SCHEDULE_CONFLICTS_APPOINTMENTS, or null for any other error. */
export function scheduleConflictsOf(err: unknown): ScheduleConflict[] | null {
  if (!(err instanceof ApiError) || err.code !== ErrorCode.SCHEDULE_CONFLICTS_APPOINTMENTS) {
    return null;
  }
  const parsed = scheduleConflictDetailsSchema.safeParse(err.details);
  return parsed.success ? parsed.data.conflicts : null;
}

/**
 * Paid visits that block a weekly schedule / slot length change. A doctor cannot cancel a visit
 * directly: a day off over it cancels and refunds it, or an admin cancels it.
 */
export function ScheduleConflictList({ conflicts }: { conflicts: readonly ScheduleConflict[] }) {
  return (
    <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
      <p className="font-medium text-amber-900">
        Chưa lưu: {conflicts.length} lịch hẹn đã thanh toán sẽ nằm ngoài lịch làm việc mới.
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-900">
        {conflicts.map((c) => (
          <li key={c.appointmentId}>
            {formatDateTime(c.startAt)} – {formatTime(c.endAt)}{' '}
            <span className="font-mono text-xs">({c.code})</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-amber-800">
        Hãy thêm ngày nghỉ trùng các giờ này (hệ thống tự huỷ và hoàn 100% cho bệnh nhân) hoặc nhờ
        quản trị viên huỷ, rồi lưu lại.
      </p>
    </div>
  );
}
