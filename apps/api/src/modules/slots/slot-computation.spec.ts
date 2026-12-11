import {
  addDays,
  clinicDateOf,
  computeSlots,
  dayOfWeek,
  isValidDateString,
  monthBounds,
  startOfClinicDay,
  type WeeklyShift,
} from './slot-computation';

const TZ = 'Asia/Ho_Chi_Minh';
const iso = (d: Date): string => d.toISOString();

/** 2026-12-14 is a Monday, 2026-12-13 a Sunday. */
const MONDAY = '2026-12-14';
const SUNDAY = '2026-12-13';

function compute(
  shifts: WeeklyShift[],
  opts: Partial<Parameters<typeof computeSlots>[0]> = {},
): { start: string; end: string }[] {
  return computeSlots({
    shifts,
    exceptions: [],
    slotDurationMin: 30,
    fromDate: MONDAY,
    toDate: MONDAY,
    timeZone: TZ,
    ...opts,
  }).map((s) => ({ start: iso(s.startAt), end: iso(s.endAt) }));
}

describe('date helpers', () => {
  it('validates real calendar dates only', () => {
    expect(isValidDateString('2026-12-31')).toBe(true);
    expect(isValidDateString('2028-02-29')).toBe(true);
    expect(isValidDateString('2026-02-29')).toBe(false);
    expect(isValidDateString('2026-13-01')).toBe(false);
    expect(isValidDateString('2026-1-01')).toBe(false);
  });

  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('maps Sunday to 0 and Monday to 1', () => {
    expect(dayOfWeek(SUNDAY)).toBe(0);
    expect(dayOfWeek(MONDAY)).toBe(1);
    expect(dayOfWeek('2026-12-19')).toBe(6);
  });

  it('converts clinic midnight to UTC (UTC+7)', () => {
    expect(iso(startOfClinicDay('2026-12-15', TZ))).toBe('2026-12-14T17:00:00.000Z');
    // 23:30Z on Dec 14 is already Dec 15 06:30 in Vietnam.
    expect(clinicDateOf(new Date('2026-12-14T23:30:00Z'), TZ)).toBe('2026-12-15');
    expect(clinicDateOf(new Date('2026-12-14T16:59:59Z'), TZ)).toBe('2026-12-14');
  });

  it('returns month bounds including leap years', () => {
    expect(monthBounds('2026-12')).toEqual({ firstDay: '2026-12-01', lastDay: '2026-12-31' });
    expect(monthBounds('2028-02')).toEqual({ firstDay: '2028-02-01', lastDay: '2028-02-29' });
    expect(() => monthBounds('2026-13')).toThrow();
  });
});

describe('computeSlots', () => {
  it('maps 08:00 clinic time to 01:00Z', () => {
    const slots = compute([{ dayOfWeek: 1, startTime: '08:00', endTime: '09:00' }]);
    expect(slots).toEqual([
      { start: '2026-12-14T01:00:00.000Z', end: '2026-12-14T01:30:00.000Z' },
      { start: '2026-12-14T01:30:00.000Z', end: '2026-12-14T02:00:00.000Z' },
    ]);
  });

  it('splits morning and afternoon shifts, sorted by start', () => {
    const slots = compute([
      { dayOfWeek: 1, startTime: '13:30', endTime: '14:30' },
      { dayOfWeek: 1, startTime: '08:00', endTime: '09:00' },
    ]);
    expect(slots.map((s) => s.start)).toEqual([
      '2026-12-14T01:00:00.000Z',
      '2026-12-14T01:30:00.000Z',
      '2026-12-14T06:30:00.000Z',
      '2026-12-14T07:00:00.000Z',
    ]);
  });

  it('drops a remainder shorter than one slot', () => {
    // 08:00-11:30 with 20 minutes = 10 slots (200 min) + 10 min dropped.
    const slots = compute([{ dayOfWeek: 1, startTime: '08:00', endTime: '11:30' }], {
      slotDurationMin: 20,
    });
    expect(slots).toHaveLength(10);
    expect(slots.at(-1)).toEqual({
      start: '2026-12-14T04:00:00.000Z',
      end: '2026-12-14T04:20:00.000Z',
    });
  });

  it('only uses shifts of the matching weekday (Sunday = 0) and skips inactive ones', () => {
    const shifts: WeeklyShift[] = [
      { dayOfWeek: 0, startTime: '08:00', endTime: '08:30' },
      { dayOfWeek: 1, startTime: '09:00', endTime: '09:30', isActive: false },
    ];
    const slots = compute(shifts, { fromDate: SUNDAY, toDate: MONDAY });
    expect(slots).toEqual([{ start: '2026-12-13T01:00:00.000Z', end: '2026-12-13T01:30:00.000Z' }]);
  });

  it('removes a whole day for an exception without times', () => {
    const slots = compute([{ dayOfWeek: 1, startTime: '08:00', endTime: '09:00' }], {
      exceptions: [{ date: MONDAY }],
    });
    expect(slots).toEqual([]);
  });

  it('removes every slot overlapping a partial exception, even partly', () => {
    const slots = compute([{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00' }], {
      exceptions: [{ date: MONDAY, startTime: '08:45', endTime: '09:00' }],
    });
    // 08:30-09:00 overlaps 08:45-09:00; 09:00-09:30 only touches its end and stays.
    expect(slots.map((s) => s.start)).toEqual([
      '2026-12-14T01:00:00.000Z',
      '2026-12-14T02:00:00.000Z',
      '2026-12-14T02:30:00.000Z',
    ]);
  });

  it('ignores exceptions on other days', () => {
    const slots = compute([{ dayOfWeek: 1, startTime: '08:00', endTime: '09:00' }], {
      exceptions: [{ date: '2026-12-15' }],
    });
    expect(slots).toHaveLength(2);
  });

  it('spans a month boundary', () => {
    const shifts = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
      dayOfWeek: d,
      startTime: '08:00',
      endTime: '08:30',
    }));
    const slots = compute(shifts, { fromDate: '2026-12-30', toDate: '2027-01-02' });
    expect(slots.map((s) => s.start)).toEqual([
      '2026-12-30T01:00:00.000Z',
      '2026-12-31T01:00:00.000Z',
      '2027-01-01T01:00:00.000Z',
      '2027-01-02T01:00:00.000Z',
    ]);
  });

  it('never returns overlapping slots when shifts overlap', () => {
    const slots = compute([
      { dayOfWeek: 1, startTime: '08:00', endTime: '09:00' },
      { dayOfWeek: 1, startTime: '08:15', endTime: '09:15' },
    ]);
    for (let i = 1; i < slots.length; i++) {
      expect(slots[i]!.start >= slots[i - 1]!.end).toBe(true);
    }
  });

  it('skips malformed shifts and rejects a bad duration', () => {
    expect(compute([{ dayOfWeek: 1, startTime: '9:00', endTime: '10:00' }])).toEqual([]);
    expect(compute([{ dayOfWeek: 1, startTime: '10:00', endTime: '09:00' }])).toEqual([]);
    expect(() => compute([], { slotDurationMin: 0 })).toThrow();
  });
});
