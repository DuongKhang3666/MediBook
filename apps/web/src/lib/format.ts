export const CLINIC_TIMEZONE = 'Asia/Ho_Chi_Minh';

const vndFormatter = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

export function formatVnd(amount: number): string {
  return vndFormatter.format(amount);
}

export function formatDateTime(iso: string | Date): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: CLINIC_TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function formatTime(iso: string | Date): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: CLINIC_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

/** "Thứ Hai, 15/12/2026" for a clinic calendar date (YYYY-MM-DD). */
export function formatClinicDate(date: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'UTC',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** Today's calendar date at the clinic, YYYY-MM-DD. */
export function clinicToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Clinic-local hour (0-23) of an instant, for morning/afternoon grouping. */
export function clinicHour(iso: string): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: CLINIC_TIMEZONE,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(iso)),
  );
}

export const WEEKDAY_LABELS = [
  'Chủ nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
] as const;
