import { describe, expect, it } from 'vitest';
import {
  doctorProfileUpdateSchema,
  scheduleExceptionCreateSchema,
  weeklyScheduleSchema,
} from './schedule';

describe('weeklyScheduleSchema', () => {
  it('accepts split shifts on the same day', () => {
    const r = weeklyScheduleSchema.safeParse({
      shifts: [
        { dayOfWeek: 1, startTime: '08:00', endTime: '11:30' },
        { dayOfWeek: 1, startTime: '13:30', endTime: '17:00' },
      ],
    });
    expect(r.success).toBe(true);
  });

  it('rejects overlapping shifts and inverted times', () => {
    expect(
      weeklyScheduleSchema.safeParse({
        shifts: [
          { dayOfWeek: 2, startTime: '08:00', endTime: '12:00' },
          { dayOfWeek: 2, startTime: '11:00', endTime: '13:00' },
        ],
      }).success,
    ).toBe(false);
    expect(
      weeklyScheduleSchema.safeParse({
        shifts: [{ dayOfWeek: 2, startTime: '12:00', endTime: '08:00' }],
      }).success,
    ).toBe(false);
  });

  it('allows back-to-back shifts', () => {
    expect(
      weeklyScheduleSchema.safeParse({
        shifts: [
          { dayOfWeek: 3, startTime: '08:00', endTime: '10:00' },
          { dayOfWeek: 3, startTime: '10:00', endTime: '12:00' },
        ],
      }).success,
    ).toBe(true);
  });
});

describe('scheduleExceptionCreateSchema', () => {
  it('accepts a full day off or a time range, not half of one', () => {
    expect(scheduleExceptionCreateSchema.safeParse({ date: '2026-12-24' }).success).toBe(true);
    expect(
      scheduleExceptionCreateSchema.safeParse({
        date: '2026-12-24',
        startTime: '08:00',
        endTime: '10:00',
      }).success,
    ).toBe(true);
    expect(
      scheduleExceptionCreateSchema.safeParse({ date: '2026-12-24', startTime: '08:00' }).success,
    ).toBe(false);
  });
});

describe('doctorProfileUpdateSchema', () => {
  it('validates fee and slot duration', () => {
    expect(doctorProfileUpdateSchema.safeParse({ consultationFee: 250000 }).success).toBe(true);
    expect(doctorProfileUpdateSchema.safeParse({ consultationFee: 250500 }).success).toBe(false);
    expect(doctorProfileUpdateSchema.safeParse({ slotDurationMin: 25 }).success).toBe(false);
  });
});
