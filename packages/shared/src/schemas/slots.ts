import { z } from 'zod';
import { clinicDateSchema } from './common';

/** What a client sees for a slot (SYSTEM_DESIGN 6.2). */
export const SlotViewStatus = {
  AVAILABLE: 'AVAILABLE',
  HELD: 'HELD',
  BOOKED: 'BOOKED',
  UNAVAILABLE: 'UNAVAILABLE',
} as const;
export type SlotViewStatus = (typeof SlotViewStatus)[keyof typeof SlotViewStatus];

export const slotViewSchema = z.object({
  id: z.string(),
  /** ISO 8601 UTC */
  startAt: z.string(),
  endAt: z.string(),
  status: z.enum(['AVAILABLE', 'HELD', 'BOOKED', 'UNAVAILABLE']),
  /** True when the HELD slot is held by the requesting user. */
  heldByMe: z.boolean(),
});
export type SlotView = z.infer<typeof slotViewSchema>;

export const doctorSlotsQuerySchema = z.object({ date: clinicDateSchema });
export type DoctorSlotsQuery = z.infer<typeof doctorSlotsQuerySchema>;

export const doctorSlotsResponseSchema = z.object({
  date: clinicDateSchema,
  timezone: z.string(),
  /** Server clock (ISO) so clients can correct their own clock skew. */
  serverNow: z.string(),
  slots: z.array(slotViewSchema),
});
export type DoctorSlotsResponse = z.infer<typeof doctorSlotsResponseSchema>;

export const availabilityQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Tháng phải có dạng YYYY-MM'),
});
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export const availabilityResponseSchema = z.object({
  month: z.string(),
  /** Only days that have at least one AVAILABLE (not held, bookable) slot. */
  days: z.array(z.object({ date: clinicDateSchema, availableCount: z.number().int() })),
});
export type AvailabilityResponse = z.infer<typeof availabilityResponseSchema>;
