/**
 * Clinic-local calendar helpers without extra dependencies (Intl only). Times are stored in
 * UTC; a clinic date such as "2026-12-15" means that day in CLINIC_TIMEZONE.
 */

/** Offset of `timeZone` from UTC at `instant`, in milliseconds. */
export function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** UTC instant of local midnight starting `date` (YYYY-MM-DD) in `timeZone`. */
export function clinicDayStartUtc(date: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  // Two passes handle zones whose offset differs between the guess and the real instant.
  let result = guess - timeZoneOffsetMs(new Date(guess), timeZone);
  result = guess - timeZoneOffsetMs(new Date(result), timeZone);
  return new Date(result);
}

/** [start, end) of a clinic-local day as UTC instants. */
export function clinicDayRangeUtc(date: string, timeZone: string): { start: Date; end: Date } {
  return {
    start: clinicDayStartUtc(date, timeZone),
    end: clinicDayStartUtc(addDays(date, 1), timeZone),
  };
}

/** Clinic-local date (YYYY-MM-DD) of an instant. */
export function toClinicDate(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
