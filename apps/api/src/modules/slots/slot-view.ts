import { type SlotView, SlotViewStatus } from '@medibook/shared';
import { addDays, clinicDateOf, startOfClinicDay } from './slot-computation';
import { parsePatientHold } from './slot-hold';

export type DbSlotStatus = 'AVAILABLE' | 'BOOKED' | 'BLOCKED';

export interface BookingWindowConfig {
  timeZone: string;
  minLeadMinutes: number;
  openDays: number;
}

/**
 * Instants a slot may start in to be bookable: [now + MIN_LEAD, start of clinic day
 * (today + OPEN_DAYS + 1)). The same window bounds slot generation, so both agree on the horizon.
 * Phase 3 hold validation should use this too.
 */
export interface BookingWindow {
  today: string;
  lastDay: string;
  earliestStart: Date;
  /** Exclusive. */
  horizonEnd: Date;
}

export function bookingWindow(now: Date, cfg: BookingWindowConfig): BookingWindow {
  const today = clinicDateOf(now, cfg.timeZone);
  const lastDay = addDays(today, cfg.openDays);
  return {
    today,
    lastDay,
    earliestStart: new Date(now.getTime() + cfg.minLeadMinutes * 60_000),
    horizonEnd: startOfClinicDay(addDays(lastDay, 1), cfg.timeZone),
  };
}

export function isWithinWindow(startAt: Date, window: BookingWindow): boolean {
  return startAt >= window.earliestStart && startAt < window.horizonEnd;
}

export interface SlotRow {
  id: string;
  startAt: Date;
  endAt: Date;
  status: DbSlotStatus;
}

export interface SlotViewContext {
  window: BookingWindow;
  /** Requesting user's id, if authenticated. */
  userId?: string;
  doctorAcceptingBookings: boolean;
}

/**
 * SYSTEM_DESIGN 6.2. Precedence: BOOKED > BLOCKED > HELD > time/policy checks > AVAILABLE.
 * A live hold wins over "too soon" so the holder keeps seeing their own slot while paying even
 * once its start drops inside MIN_LEAD (others cannot book a HELD slot anyway).
 */
export function toSlotView(
  slot: SlotRow,
  holdValue: string | null | undefined,
  ctx: SlotViewContext,
): SlotView {
  const base = {
    id: slot.id,
    startAt: slot.startAt.toISOString(),
    endAt: slot.endAt.toISOString(),
    heldByMe: false,
  };
  if (slot.status === 'BOOKED') return { ...base, status: SlotViewStatus.BOOKED };
  if (slot.status === 'BLOCKED') return { ...base, status: SlotViewStatus.UNAVAILABLE };
  if (holdValue) {
    const hold = parsePatientHold(holdValue);
    const heldByMe = !!ctx.userId && hold?.userId === ctx.userId;
    return { ...base, status: SlotViewStatus.HELD, heldByMe };
  }
  if (!ctx.doctorAcceptingBookings || !isWithinWindow(slot.startAt, ctx.window)) {
    return { ...base, status: SlotViewStatus.UNAVAILABLE };
  }
  return { ...base, status: SlotViewStatus.AVAILABLE };
}
