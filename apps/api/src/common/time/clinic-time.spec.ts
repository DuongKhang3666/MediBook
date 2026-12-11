import { addDays, clinicDayRangeUtc, toClinicDate } from './clinic-time';

const VN = 'Asia/Ho_Chi_Minh';

describe('clinic-time', () => {
  it('maps a Vietnam calendar day to UTC (+07:00)', () => {
    const { start, end } = clinicDayRangeUtc('2026-12-15', VN);
    expect(start.toISOString()).toBe('2026-12-14T17:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-15T17:00:00.000Z');
  });

  it('handles DST zones', () => {
    // New York switches to DST on 2026-03-08: that day is 23 hours long.
    const { start, end } = clinicDayRangeUtc('2026-03-08', 'America/New_York');
    expect(start.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(end.toISOString()).toBe('2026-03-09T04:00:00.000Z');
  });

  it('gives the clinic-local date of an instant', () => {
    expect(toClinicDate(new Date('2026-12-14T17:30:00Z'), VN)).toBe('2026-12-15');
    expect(toClinicDate(new Date('2026-12-14T16:59:59Z'), VN)).toBe('2026-12-14');
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
});
