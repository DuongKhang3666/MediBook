import { z } from 'zod';
import { clinicDateSchema, paginationQuerySchema } from './common';
import { paymentProviderSchema, paymentStatusSchema } from './payments';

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
  checkedInAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  /** Visit notes written by the doctor on completion. */
  doctorNotes: z.string().nullable(),
  /** Only for the patient's own CONFIRMED appointment: what cancelling now would refund. */
  cancellation: z
    .object({
      allowed: z.boolean(),
      /** VND refunded if cancelled now (0 inside the no-refund window). */
      refundAmount: z.number().int(),
    })
    .nullable(),
  /** COMPLETED and not reviewed yet. */
  canReview: z.boolean(),
  createdAt: z.string(),
});
export type Appointment = z.infer<typeof appointmentSchema>;

/** The payment that matters for an appointment: the paid one if any, else the latest attempt. */
export const appointmentPaymentSchema = z.object({
  id: z.string(),
  provider: paymentProviderSchema,
  status: paymentStatusSchema,
  /** VND */
  amount: z.number().int(),
  /** VND refunded so far (stays 0 while a refund is still REFUND_PENDING). */
  refundedAmount: z.number().int(),
  paidAt: z.string().nullable(),
  failureReason: z.string().nullable(),
});
export type AppointmentPayment = z.infer<typeof appointmentPaymentSchema>;

/** GET /appointments/:id: the list item plus its payment. */
export const appointmentDetailSchema = appointmentSchema.extend({
  payment: appointmentPaymentSchema.nullable(),
});
export type AppointmentDetail = z.infer<typeof appointmentDetailSchema>;

/** `scope` splits the patient's list into upcoming (startAt >= now) and past. */
export const myAppointmentsQuerySchema = paginationQuerySchema.extend({
  status: appointmentStatusSchema.optional(),
  scope: z.enum(['upcoming', 'past']).optional(),
});
export type MyAppointmentsQuery = z.infer<typeof myAppointmentsQuerySchema>;

/** POST /appointments/:id/cancel and POST /admin/appointments/:id/cancel (SYSTEM_DESIGN 2.4). */
export const cancelAppointmentSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  /**
   * Patient only: the refund the dialog showed (`cancellation.refundAmount`). The server refuses
   * (409 CANCELLATION_REFUND_CHANGED) if the policy now gives a different amount.
   */
  expectedRefundAmount: z.number().int().min(0).optional(),
});
export type CancelAppointmentInput = z.infer<typeof cancelAppointmentSchema>;

export const cancelAppointmentResponseSchema = z.object({
  appointment: appointmentSchema,
  /** VND that will be refunded (the refund itself completes asynchronously). */
  refundAmount: z.number().int(),
});
export type CancelAppointmentResponse = z.infer<typeof cancelAppointmentResponseSchema>;

export const appointmentPatientSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  /** YYYY-MM-DD */
  dateOfBirth: z.string().nullable(),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']).nullable(),
  allergies: z.string().nullable(),
});
export type AppointmentPatient = z.infer<typeof appointmentPatientSchema>;

/** Doctor's and admin's view: the patient instead of cancellation hints. */
export const staffAppointmentSchema = appointmentSchema
  .omit({ cancellation: true, canReview: true })
  .extend({ patient: appointmentPatientSchema });
export type StaffAppointment = z.infer<typeof staffAppointmentSchema>;

/** GET /doctor/appointments */
export const doctorAppointmentsQuerySchema = paginationQuerySchema.extend({
  /** Clinic-local date; defaults to today on the server. */
  date: clinicDateSchema.optional(),
  status: appointmentStatusSchema.optional(),
});
export type DoctorAppointmentsQuery = z.infer<typeof doctorAppointmentsQuerySchema>;

/** PATCH /doctor/appointments/:id/complete */
export const completeAppointmentSchema = z.object({
  notes: z.string().trim().max(5000).optional(),
});
export type CompleteAppointmentInput = z.infer<typeof completeAppointmentSchema>;

/** POST /appointments/:id/review */
export const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional(),
});
export type CreateReviewInput = z.infer<typeof createReviewSchema>;

export const myReviewSchema = z.object({
  id: z.string(),
  appointmentId: z.string(),
  rating: z.number().int(),
  comment: z.string().nullable(),
  createdAt: z.string(),
});
export type MyReview = z.infer<typeof myReviewSchema>;
