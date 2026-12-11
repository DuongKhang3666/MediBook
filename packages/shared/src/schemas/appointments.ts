import { z } from 'zod';
import { paginationQuerySchema } from './common';

export const appointmentStatusSchema = z.enum([
  'PENDING_PAYMENT',
  'CONFIRMED',
  'CHECKED_IN',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED',
  'NO_SHOW',
]);

/** POST /appointments/hold (SYSTEM_DESIGN 6.4). */
export const holdRequestSchema = z.object({
  slotId: z.string().min(1).max(40),
  reason: z.string().trim().max(500).optional(),
});
export type HoldRequest = z.infer<typeof holdRequestSchema>;

export const holdResponseSchema = z.object({
  appointmentId: z.string(),
  /** ISO. What the patient sees (HOLD_TTL); the server keeps the slot GRACE longer for late IPNs. */
  holdExpiresAt: z.string(),
  /** ISO server clock, for clock-skew correction of the countdown. */
  serverNow: z.string(),
});
export type HoldResponse = z.infer<typeof holdResponseSchema>;

export const appointmentDoctorSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  title: z.string(),
  avatarUrl: z.string().nullable(),
  specialtyName: z.string(),
});

export const appointmentSchema = z.object({
  id: z.string(),
  /** Human-friendly booking code shown to patients and on emails. */
  code: z.string(),
  status: appointmentStatusSchema,
  slotId: z.string(),
  startAt: z.string(),
  endAt: z.string(),
  doctor: appointmentDoctorSchema,
  /** VND */
  priceAtBooking: z.number().int(),
  reason: z.string().nullable(),
  holdExpiresAt: z.string().nullable(),
  confirmedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  createdAt: z.string(),
});
export type Appointment = z.infer<typeof appointmentSchema>;

/** `scope` splits the patient's list into upcoming (startAt >= now) and past. */
export const myAppointmentsQuerySchema = paginationQuerySchema.extend({
  status: appointmentStatusSchema.optional(),
  scope: z.enum(['upcoming', 'past']).optional(),
});
export type MyAppointmentsQuery = z.infer<typeof myAppointmentsQuerySchema>;
