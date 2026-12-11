import { patientHoldValue, regenLockValue } from './slot-hold';
import { bookingWindow, type SlotRow, type SlotViewContext, toSlotView } from './slot-view';

const TZ = 'Asia/Ho_Chi_Minh';
/** 2026-12-15 09:05 clinic time. */
const NOW = new Date('2026-12-15T02:05:00Z');
const window = bookingWindow(NOW, { timeZone: TZ, minLeadMinutes: 30, openDays: 30 });

function slot(startIso: string, status: SlotRow['status'] = 'AVAILABLE'): SlotRow {
  const startAt = new Date(startIso);
  return { id: 's1', startAt, endAt: new Date(startAt.getTime() + 30 * 60_000), status };
}

const ctx: SlotViewContext = { window, userId: 'user-me', doctorAcceptingBookings: true };
const LATER = '2026-12-15T04:00:00Z'; // 11:00 local

describe('bookingWindow', () => {
  it('uses clinic dates and an exclusive horizon at the end of today + OPEN_DAYS', () => {
    expect(window.today).toBe('2026-12-15');
    expect(window.lastDay).toBe('2027-01-14');
    expect(window.earliestStart.toISOString()).toBe('2026-12-15T02:35:00.000Z');
    expect(window.horizonEnd.toISOString()).toBe('2027-01-14T17:00:00.000Z');
  });
});

describe('toSlotView', () => {
  it('AVAILABLE without a hold', () => {
    expect(toSlotView(slot(LATER), null, ctx)).toMatchObject({
      status: 'AVAILABLE',
      heldByMe: false,
      startAt: '2026-12-15T04:00:00.000Z',
    });
  });

  it('HELD with heldByMe computed from the hold value', () => {
    expect(toSlotView(slot(LATER), patientHoldValue('a1', 'user-me'), ctx)).toMatchObject({
      status: 'HELD',
      heldByMe: true,
    });
    expect(toSlotView(slot(LATER), patientHoldValue('a1', 'other'), ctx)).toMatchObject({
      status: 'HELD',
      heldByMe: false,
    });
    expect(
      toSlotView(slot(LATER), patientHoldValue('a1', 'user-me'), { ...ctx, userId: undefined }),
    ).toMatchObject({ status: 'HELD', heldByMe: false });
    expect(toSlotView(slot(LATER), regenLockValue('t'), ctx)).toMatchObject({
      status: 'HELD',
      heldByMe: false,
    });
  });

  it('BOOKED and BLOCKED win over any hold', () => {
    const hold = patientHoldValue('a1', 'user-me');
    expect(toSlotView(slot(LATER, 'BOOKED'), hold, ctx).status).toBe('BOOKED');
    expect(toSlotView(slot(LATER, 'BLOCKED'), hold, ctx).status).toBe('UNAVAILABLE');
  });

  it('UNAVAILABLE when starting before now + MIN_LEAD (boundary is bookable)', () => {
    expect(toSlotView(slot('2026-12-15T02:30:00Z'), null, ctx).status).toBe('UNAVAILABLE');
    expect(toSlotView(slot('2026-12-15T02:35:00Z'), null, ctx).status).toBe('AVAILABLE');
    expect(toSlotView(slot('2026-12-15T01:00:00Z'), null, ctx).status).toBe('UNAVAILABLE');
  });

  it('UNAVAILABLE beyond the horizon', () => {
    expect(toSlotView(slot('2027-01-14T10:00:00Z'), null, ctx).status).toBe('AVAILABLE');
    expect(toSlotView(slot('2027-01-14T17:00:00Z'), null, ctx).status).toBe('UNAVAILABLE');
  });

  it('UNAVAILABLE when the doctor is not accepting bookings', () => {
    expect(toSlotView(slot(LATER), null, { ...ctx, doctorAcceptingBookings: false }).status).toBe(
      'UNAVAILABLE',
    );
  });

  it('keeps showing a live hold even once it is inside MIN_LEAD', () => {
    expect(
      toSlotView(slot('2026-12-15T02:30:00Z'), patientHoldValue('a1', 'user-me'), ctx),
    ).toMatchObject({ status: 'HELD', heldByMe: true });
  });
});
