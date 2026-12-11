import { HttpStatus } from '@nestjs/common';
import { AppointmentStatus, type Prisma } from '@prisma/client';
import { ErrorCode, type ScheduleConflict, type ScheduleConflictDetails } from '@medibook/shared';
import { AppException } from '../../common/exceptions/app.exception';
import { lockDoctorSlots } from '../booking/booking-locks';
import {
  clinicDateOf,
  computeSlots,
  type TimeRange,
  type WeeklyShift,
} from '../slots/slot-computation';

type Tx = Prisma.TransactionClient;

/**
 * Waits for the per-doctor slot lock, which a regeneration may hold for a while (it locks every
 * future slot): Prisma's 2s/5s defaults would turn that wait into a 500.
 */
export const SCHEDULE_CHANGE_TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

export interface ScheduleChange {
  /** The new weekly template; omitted = unchanged. */
  shifts?: readonly WeeklyShift[];
  /** The new slot length; omitted = unchanged. */
  slotDurationMin?: number;
}

export interface UpcomingVisit extends TimeRange {
  id: string;
  code: string;
}

const key = (r: TimeRange): string => `${r.startAt.getTime()}-${r.endAt.getTime()}`;

/**
 * Pure part of the check: visits whose exact slot the current template produces but the new one
 * does not. Days off are ignored on both sides (only the template and slot length change here),
 * and a visit that already did not fit the current template (an older change) is not blamed on
 * this one, so it never blocks every later edit.
 */
export function findScheduleConflicts(
  visits: readonly UpcomingVisit[],
  current: { shifts: readonly WeeklyShift[]; slotDurationMin: number },
  next: { shifts: readonly WeeklyShift[]; slotDurationMin: number },
  timeZone: string,
): UpcomingVisit[] {
  if (visits.length === 0) return [];
  const dates = visits.map((v) => clinicDateOf(v.startAt, timeZone)).sort();
  const fromDate = dates[0];
  const toDate = dates.at(-1);
  if (!fromDate || !toDate) return [];
  const range = { fromDate, toDate, timeZone, exceptions: [] };
  const before = new Set(computeSlots({ ...range, ...current }).map(key));
  const after = new Set(computeSlots({ ...range, ...next }).map(key));
  return visits.filter((v) => before.has(key(v)) && !after.has(key(v)));
}

/**
 * Call inside the transaction (with SCHEDULE_CHANGE_TX_OPTIONS) that saves a weekly schedule or slot length change, BEFORE the
 * write. Takes the per-doctor slot lock (the same one regeneration and cancellations take), so
 * two concurrent edits are checked one after the other against the schedule each will replace.
 * Throws 409 SCHEDULE_CONFLICTS_APPOINTMENTS with the visits to cancel first.
 *
 * A hold being paid right now is not covered: if it confirms after the change, regeneration keeps
 * its slot and logs it, as before.
 */
export async function assertNoScheduleConflicts(
  tx: Tx,
  doctorId: string,
  change: ScheduleChange,
  opts: { now: Date; timeZone: string },
): Promise<void> {
  if (change.shifts === undefined && change.slotDurationMin === undefined) return;
  await lockDoctorSlots(tx, doctorId);
  const doctor = await tx.doctorProfile.findUnique({
    where: { id: doctorId },
    select: {
      slotDurationMin: true,
      schedules: {
        where: { isActive: true },
        select: { dayOfWeek: true, startTime: true, endTime: true },
      },
    },
  });
  if (!doctor) return;
  const current = { shifts: doctor.schedules, slotDurationMin: doctor.slotDurationMin };
  const next = {
    shifts: change.shifts ?? current.shifts,
    slotDurationMin: change.slotDurationMin ?? current.slotDurationMin,
  };
  if (next.slotDurationMin === current.slotDurationMin && change.shifts === undefined) return;

  // Only visits that have not started: regeneration never touches a started slot, and a started
  // visit (CONFIRMED or CHECKED_IN) can no longer be cancelled by a day off, so blocking on it
  // would leave the doctor stuck until it ends.
  const rows = await tx.appointment.findMany({
    where: {
      doctorId,
      status: AppointmentStatus.CONFIRMED,
      slot: { startAt: { gt: opts.now } },
    },
    select: { id: true, code: true, slot: { select: { startAt: true, endAt: true } } },
    orderBy: { slot: { startAt: 'asc' } },
  });
  const visits = rows.map((r) => ({ id: r.id, code: r.code, ...r.slot }));
  const conflicts = findScheduleConflicts(visits, current, next, opts.timeZone);
  if (conflicts.length === 0) return;

  const details: ScheduleConflictDetails = {
    conflicts: conflicts.map((c): ScheduleConflict => ({
      appointmentId: c.id,
      code: c.code,
      startAt: c.startAt.toISOString(),
      endAt: c.endAt.toISOString(),
    })),
  };
  throw new AppException(
    ErrorCode.SCHEDULE_CONFLICTS_APPOINTMENTS,
    HttpStatus.CONFLICT,
    `${conflicts.length} upcoming appointment(s) would fall outside the new schedule`,
    details,
  );
}
