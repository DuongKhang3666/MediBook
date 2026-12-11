import { describe, expect, it } from 'vitest';
import { clinicDateSchema, paginationQuerySchema, timeOfDaySchema } from './common';

describe('paginationQuerySchema', () => {
  it('applies defaults and coerces strings', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(paginationQuerySchema.parse({ page: '3', pageSize: '50' })).toEqual({
      page: 3,
      pageSize: 50,
    });
  });

  it('rejects out-of-range values', () => {
    expect(paginationQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
  });
});

describe('date/time schemas', () => {
  it('validates formats', () => {
    expect(clinicDateSchema.safeParse('2026-12-15').success).toBe(true);
    expect(clinicDateSchema.safeParse('15/12/2026').success).toBe(false);
    expect(clinicDateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(clinicDateSchema.safeParse('2026-13-45').success).toBe(false);
    expect(clinicDateSchema.safeParse('2028-02-29').success).toBe(true);
    expect(timeOfDaySchema.safeParse('08:30').success).toBe(true);
    expect(timeOfDaySchema.safeParse('24:00').success).toBe(false);
  });
});
