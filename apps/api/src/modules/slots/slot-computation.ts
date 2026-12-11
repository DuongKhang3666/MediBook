import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/**
 * Pure slot arithmetic (SYSTEM_DESIGN 6.1). No DB, no clock: every input is explicit so it can be
 * unit tested. Clinic-local calendar dates are plain "YYYY-MM-DD" strings; instants are UTC Dates.
 */

export interface WeeklyShift {
  /** 0 = Sunday ... 6 = Saturday, in clinic time. */
  dayOfWeek: number;
  /** "HH:mm" clinic-local. */
  startTime: string;
  /** "HH:mm" clinic-local, exclusive. */
  endTime: string;
  isActive?: boolean;
}

export interface ScheduleExceptionInput {
  /** Clinic-local date "YYYY-MM-DD". */
  date: string;
  /** Both null/undefined = the whole day is off. */
  startTime?: string | null;
  endTime?: string | null;
}

export interface TimeRange {
  startAt: Date;
  endAt: Date;
}

export interface ComputeSlotsInput {
  shifts: readonly WeeklyShift[];
  exceptions: readonly ScheduleExceptionInput[];
  slotDurationMin: number;
  /** Inclusive clinic-local dates. */
  fromDate: string;
  toDate: string;
  timeZone: string;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTE_MS = 60_000;

/** True for a real calendar date in "YYYY-MM-DD" form (rejects 2026-02-30). */
export function isValidDateString(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function parseDate(value: string): Date {
  if (!isValidDateString(value)) throw new Error(`Invalid date "${value}"`);
  const m = DATE_RE.exec(value) as RegExpExecArray;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

/** Calendar arithmetic on "YYYY-MM-DD" (time-zone free). */
export function addDays(date: string, days: number): string {
  const d = parseDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday, matching WeeklySchedule.dayOfWeek and JS getDay(). */
export function dayOfWeek(date: string): number {
  return parseDate(date).getUTCDay();
}

/** Clinic-local calendar date of an instant. */
export function clinicDateOf(instant: Date, timeZone: string): string {
  return formatInTimeZone(instant, timeZone, 'yyyy-MM-dd');
}

/** UTC instant of clinic-local midnight starting `date`. */
export function startOfClinicDay(date: string, timeZone: string): Date {
  parseDate(date);
  return fromZonedTime(`${date}T00:00:00`, timeZone);
}

/** [first day, last day] of a "YYYY-MM" month as clinic-local dates. */
export function monthBounds(month: string): { firstDay: string; lastDay: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) throw new Error(`Invalid month "${month}"`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) throw new Error(`Invalid month "${month}"`);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { firstDay: `${month}-01`, lastDay: `${month}-${String(last).padStart(2, '0')}` };
}

/** Converts a clinic-local wall-clock time on `date` to UTC. Returns null for malformed input. */
function localInstant(date: string, time: string, timeZone: string): Date | null {
  if (!TIME_RE.test(time)) return null;
  return fromZonedTime(`${date}T${time}:00`, timeZone);
}

export function overlaps(a: TimeRange, b: TimeRange): boolean {
  return a.startAt.getTime() < b.endAt.getTime() && b.startAt.getTime() < a.endAt.getTime();
}

/** UTC ranges blocked by exceptions. A missing/partial time range means the whole day. */
export function exceptionRanges(
  exceptions: readonly ScheduleExceptionInput[],
  timeZone: string,
): TimeRange[] {
  const ranges: TimeRange[] = [];
  for (const ex of exceptions) {
    if (!isValidDateString(ex.date)) continue;
    const start = ex.startTime && ex.endTime ? localInstant(ex.date, ex.startTime, timeZone) : null;
    const end = ex.startTime && ex.endTime ? localInstant(ex.date, ex.endTime, timeZone) : null;
    if (start && end && start < end) {
      ranges.push({ startAt: start, endAt: end });
    } else {
      // Whole day (also the safe fallback for a malformed partial range: block more, never less).
      ranges.push({
        startAt: startOfClinicDay(ex.date, timeZone),
        endAt: startOfClinicDay(addDays(ex.date, 1), timeZone),
      });
    }
  }
  return ranges;
}

/**
 * Slots for every clinic-local date in [fromDate, toDate]: weekly shifts split into
 * `slotDurationMin` pieces (a shorter remainder is dropped), minus any slot that overlaps an
 * exception at all. Output is sorted by startAt and never contains overlapping slots, even if the
 * weekly shifts themselves overlap.
 */
export function computeSlots(input: ComputeSlotsInput): TimeRange[] {
  const { shifts, slotDurationMin, timeZone } = input;
  if (!Number.isInteger(slotDurationMin) || slotDurationMin <= 0) {
    throw new Error(`Invalid slotDurationMin ${slotDurationMin}`);
  }
  const durationMs = slotDurationMin * MINUTE_MS;
  const blocked = exceptionRanges(input.exceptions, timeZone);

  const byDay = new Map<number, WeeklyShift[]>();
  for (const s of shifts) {
    if (s.isActive === false) continue;
    const list = byDay.get(s.dayOfWeek) ?? [];
    list.push(s);
    byDay.set(s.dayOfWeek, list);
  }

  const candidates: TimeRange[] = [];
  for (let date = input.fromDate; date <= input.toDate; date = addDays(date, 1)) {
    for (const shift of byDay.get(dayOfWeek(date)) ?? []) {
      const shiftStart = localInstant(date, shift.startTime, timeZone);
      const shiftEnd = localInstant(date, shift.endTime, timeZone);
      if (!shiftStart || !shiftEnd || shiftStart >= shiftEnd) continue;
      for (let t = shiftStart.getTime(); t + durationMs <= shiftEnd.getTime(); t += durationMs) {
        const slot = { startAt: new Date(t), endAt: new Date(t + durationMs) };
        if (!blocked.some((b) => overlaps(slot, b))) candidates.push(slot);
      }
    }
  }

  candidates.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const result: TimeRange[] = [];
  for (const slot of candidates) {
    const prev = result[result.length - 1];
    if (prev && prev.endAt.getTime() > slot.startAt.getTime()) continue; // overlapping shifts
    result.push(slot);
  }
  return result;
}
