import { describe, expect, it } from 'vitest';
import { formatDateTime, formatVnd } from './format';

describe('format', () => {
  it('formats VND without decimals', () => {
    expect(formatVnd(250000).replace(/\s/g, ' ')).toBe('250.000 ₫');
  });

  it('displays time in clinic timezone', () => {
    // 01:30 UTC = 08:30 Asia/Ho_Chi_Minh
    expect(formatDateTime('2026-12-15T01:30:00Z')).toContain('08:30');
  });
});
