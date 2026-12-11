import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetServerClock, serverNow, syncFromDateHeader, syncFromServerNow } from './server-clock';

describe('server clock', () => {
  afterEach(() => {
    resetServerClock();
    vi.useRealTimers();
  });

  it('corrects a device clock that runs 5 minutes fast', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T10:05:00Z'));
    syncFromServerNow('2026-12-11T10:00:00.000Z');
    expect(new Date(serverNow()).toISOString()).toBe('2026-12-11T10:00:00.000Z');
  });

  it('uses the Date header only until a precise serverNow arrives', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T10:00:00Z'));
    syncFromDateHeader('Fri, 11 Dec 2026 10:10:00 GMT');
    // Header has 1s resolution, so the estimate is the middle of that second.
    expect(serverNow() - Date.now()).toBe(600_500);
    syncFromServerNow('2026-12-11T10:00:00.000Z');
    syncFromDateHeader('Fri, 11 Dec 2026 10:20:00 GMT');
    expect(serverNow()).toBe(Date.now());
  });
});
