import { fromZonedTime } from 'date-fns-tz';
import { findScheduleConflicts, type UpcomingVisit } from './schedule-conflicts';

const TZ = 'Asia/Ho_Chi_Minh';
/** 2026-12-14 is a Monday. */
const MONDAY = '2026-12-14';
const at = (hhmm: string, date = MONDAY) => fromZonedTime(`${date}T${hhmm}:00`, TZ);
const visit = (id: string, start: string, minutes = 30, date = MONDAY): UpcomingVisit => ({
  id,
  code: `MB-${id}`,
  startAt: at(start, date),
  endAt: new Date(at(start, date).getTime() + minutes * 60_000),
});

const morning = { dayOfWeek: 1, startTime: '08:00', endTime: '12:00' };
const afternoon = { dayOfWeek: 1, startTime: '13:00', endTime: '17:00' };
const current = { shifts: [morning, afternoon], slotDurationMin: 30 };

describe('findScheduleConflicts', () => {
  it('flags a visit whose shift is removed', () => {
    const v = visit('a', '09:00');
    const conflicts = findScheduleConflicts(
      [v, visit('b', '14:00')],
      current,
      { shifts: [afternoon], slotDurationMin: 30 },
      TZ,
    );
    expect(conflicts.map((c) => c.id)).toEqual(['a']);
  });

  it('flags every visit when the slot length changes', () => {
    const conflicts = findScheduleConflicts(
      [visit('a', '09:00'), visit('b', '14:00')],
      current,
      { shifts: current.shifts, slotDurationMin: 45 },
      TZ,
    );
    expect(conflicts.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('keeps visits that still match an identical slot', () => {
    // A longer shift with the same start and slot length keeps every existing slot.
    const conflicts = findScheduleConflicts(
      [visit('a', '09:00')],
      current,
      { shifts: [{ ...morning, endTime: '12:30' }, afternoon], slotDurationMin: 30 },
      TZ,
    );
    expect(conflicts).toEqual([]);
  });

  it('flags a visit whose slot boundaries move', () => {
    // Shift now starts at 08:15: slots are 08:15, 08:45, ... so 09:00-09:30 is gone.
    const conflicts = findScheduleConflicts(
      [visit('a', '09:00')],
      current,
      { shifts: [{ ...morning, startTime: '08:15' }, afternoon], slotDurationMin: 30 },
      TZ,
    );
    expect(conflicts.map((c) => c.id)).toEqual(['a']);
  });

  it('does not blame the change for a visit that already did not fit', () => {
    // 07:00 is outside the current template (booked before an older change).
    const conflicts = findScheduleConflicts(
      [visit('old', '07:00')],
      current,
      { shifts: [afternoon], slotDurationMin: 30 },
      TZ,
    );
    expect(conflicts).toEqual([]);
  });

  it('checks visits on several dates', () => {
    const nextMonday = '2026-12-21';
    const conflicts = findScheduleConflicts(
      [visit('a', '14:00'), visit('b', '09:00', 30, nextMonday)],
      current,
      { shifts: [afternoon], slotDurationMin: 30 },
      TZ,
    );
    expect(conflicts.map((c) => c.id)).toEqual(['b']);
  });

  it('returns nothing without visits', () => {
    expect(findScheduleConflicts([], current, { shifts: [], slotDurationMin: 30 }, TZ)).toEqual([]);
  });
});
