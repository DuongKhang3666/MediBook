import { z } from 'zod';
import { appointmentStatusSchema } from './appointments';
import { emailSchema, fullNameSchema, phoneSchema, roleSchema } from './auth';
import { clinicDateSchema, paginationQuerySchema } from './common';
import { paymentProviderSchema, paymentStatusSchema } from './payments';
import { doctorProfileUpdateSchema } from './schedule';

const booleanQuery = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

/** Inclusive clinic-local date range used by admin lists and stats. */
const dateRange = {
  from: clinicDateSchema.optional(),
  to: clinicDateSchema.optional(),
};

// ---- Specialties ----
export const specialtyInputSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Slug chỉ gồm chữ thường, số và dấu gạch ngang')
    .max(80),
  description: z.string().trim().max(1000).nullable().optional(),
  iconUrl: z.string().url().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type SpecialtyInput = z.infer<typeof specialtyInputSchema>;
export const specialtyUpdateSchema = specialtyInputSchema.partial();
export type SpecialtyUpdateInput = z.infer<typeof specialtyUpdateSchema>;

export const adminSpecialtySchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  iconUrl: z.string().nullable(),
  isActive: z.boolean(),
  doctorCount: z.number().int(),
});
export type AdminSpecialty = z.infer<typeof adminSpecialtySchema>;

// ---- Doctors ----
export const adminDoctorCreateSchema = z.object({
  email: emailSchema,
  fullName: fullNameSchema,
  phone: phoneSchema.optional(),
  specialtyId: z.string().min(1).max(40),
  title: z.string().trim().min(2).max(50),
  bio: z.string().trim().max(2000).optional(),
  yearsOfExperience: z.number().int().min(0).max(70).default(0),
  consultationFee: doctorProfileUpdateSchema.shape.consultationFee.unwrap(),
  slotDurationMin: doctorProfileUpdateSchema.shape.slotDurationMin.unwrap().default(30),
});
export type AdminDoctorCreateInput = z.infer<typeof adminDoctorCreateSchema>;

export const adminDoctorUpdateSchema = z
  .object({
    fullName: fullNameSchema,
    phone: phoneSchema.nullable(),
    specialtyId: z.string().min(1).max(40),
    yearsOfExperience: z.number().int().min(0).max(70),
    /** Locks or unlocks the doctor's account. */
    isActive: z.boolean(),
  })
  .partial()
  .extend(doctorProfileUpdateSchema.shape);
export type AdminDoctorUpdateInput = z.infer<typeof adminDoctorUpdateSchema>;

export const adminDoctorListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  specialtyId: z.string().max(40).optional(),
  isActive: booleanQuery,
});
export type AdminDoctorListQuery = z.infer<typeof adminDoctorListQuerySchema>;

export const adminDoctorSchema = z.object({
  id: z.string(),
  userId: z.string(),
  email: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  title: z.string(),
  specialty: z.object({ id: z.string(), name: z.string() }),
  yearsOfExperience: z.number().int(),
  consultationFee: z.number().int(),
  slotDurationMin: z.number().int(),
  isAcceptingBookings: z.boolean(),
  isActive: z.boolean(),
  /** false until the doctor accepted the invite. */
  hasPassword: z.boolean(),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  createdAt: z.string(),
});
export type AdminDoctor = z.infer<typeof adminDoctorSchema>;

// ---- Users ----
export const adminUserListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  role: roleSchema.optional(),
  isActive: booleanQuery,
});
export type AdminUserListQuery = z.infer<typeof adminUserListQuerySchema>;

export const adminUserUpdateSchema = z.object({ isActive: z.boolean() });
export type AdminUserUpdateInput = z.infer<typeof adminUserUpdateSchema>;

export const adminUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  role: roleSchema,
  isActive: z.boolean(),
  emailVerified: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

// ---- Appointments ----
export const adminAppointmentsQuerySchema = paginationQuerySchema.extend({
  status: appointmentStatusSchema.optional(),
  doctorId: z.string().max(40).optional(),
  /** Booking code or patient name/email. */
  q: z.string().trim().max(100).optional(),
  ...dateRange,
});
export type AdminAppointmentsQuery = z.infer<typeof adminAppointmentsQuerySchema>;

// ---- Payments ----
export const adminPaymentsQuerySchema = paginationQuerySchema.extend({
  status: paymentStatusSchema.optional(),
  provider: paymentProviderSchema.optional(),
  /** Only payments that need a human (refund stuck, admin action required). */
  needsAttention: booleanQuery,
  ...dateRange,
});
export type AdminPaymentsQuery = z.infer<typeof adminPaymentsQuerySchema>;

export const adminPaymentSchema = z.object({
  id: z.string(),
  appointmentId: z.string(),
  appointmentCode: z.string(),
  patientName: z.string(),
  provider: paymentProviderSchema,
  status: paymentStatusSchema,
  amount: z.number().int(),
  refundedAmount: z.number().int(),
  txnRef: z.string(),
  providerTxnId: z.string().nullable(),
  failureReason: z.string().nullable(),
  paidAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AdminPayment = z.infer<typeof adminPaymentSchema>;

/**
 * POST /admin/payments/:id/refund: always the full remaining amount. Partial refunds are out of
 * scope until Payment stores the requested amount (a requeued job would refund the remainder).
 */
export const adminRefundSchema = z.object({
  reason: z.string().trim().min(3).max(200),
});
export type AdminRefundInput = z.infer<typeof adminRefundSchema>;

// ---- Stats ----
export const statsRangeQuerySchema = z.object(dateRange);
export type StatsRangeQuery = z.infer<typeof statsRangeQuerySchema>;

export const statsOverviewSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** VND: payments SUCCEEDED (paid in range) minus refunds. */
  revenue: z.number().int(),
  appointments: z.number().int(),
  completed: z.number().int(),
  cancelled: z.number().int(),
  noShow: z.number().int(),
  /** 0..1, over appointments that reached CONFIRMED. */
  cancelRate: z.number(),
  noShowRate: z.number(),
  bySpecialty: z.array(
    z.object({ specialtyId: z.string(), name: z.string(), count: z.number().int() }),
  ),
  topDoctors: z.array(
    z.object({
      doctorId: z.string(),
      fullName: z.string(),
      appointments: z.number().int(),
      revenue: z.number().int(),
      ratingAvg: z.number(),
    }),
  ),
});
export type StatsOverview = z.infer<typeof statsOverviewSchema>;

export const revenueQuerySchema = statsRangeQuerySchema.extend({
  groupBy: z.enum(['day', 'month']).default('day'),
});
export type RevenueQuery = z.infer<typeof revenueQuerySchema>;

export const revenuePointSchema = z.object({
  /** YYYY-MM-DD or YYYY-MM, clinic timezone. */
  period: z.string(),
  revenue: z.number().int(),
  appointments: z.number().int(),
});
export type RevenuePoint = z.infer<typeof revenuePointSchema>;

// ---- Audit logs ----
export const auditLogQuerySchema = paginationQuerySchema.extend({
  action: z.string().trim().max(60).optional(),
  entity: z.string().trim().max(40).optional(),
  entityId: z.string().trim().max(40).optional(),
  actorId: z.string().trim().max(40).optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;

export const auditLogSchema = z.object({
  id: z.string(),
  actor: z.object({ id: z.string(), fullName: z.string(), role: roleSchema }).nullable(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  createdAt: z.string(),
});
export type AuditLog = z.infer<typeof auditLogSchema>;
