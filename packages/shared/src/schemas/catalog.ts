import { z } from 'zod';
import { clinicDateSchema, paginationQuerySchema } from './common';

export const specialtySchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  iconUrl: z.string().nullable(),
});
export type Specialty = z.infer<typeof specialtySchema>;

export const doctorSummarySchema = z.object({
  id: z.string(),
  fullName: z.string(),
  avatarUrl: z.string().nullable(),
  title: z.string(),
  specialty: specialtySchema.pick({ id: true, name: true, slug: true }),
  yearsOfExperience: z.number().int(),
  /** VND */
  consultationFee: z.number().int(),
  ratingAvg: z.number(),
  ratingCount: z.number().int(),
  isAcceptingBookings: z.boolean(),
});
export type DoctorSummary = z.infer<typeof doctorSummarySchema>;

export const doctorDetailSchema = doctorSummarySchema.extend({
  bio: z.string().nullable(),
  slotDurationMin: z.number().int(),
});
export type DoctorDetail = z.infer<typeof doctorDetailSchema>;

export const doctorListQuerySchema = paginationQuerySchema.extend({
  /** Specialty slug. */
  specialty: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,80}$/)
    .optional(),
  /** Free text over the doctor's name. */
  q: z.string().trim().max(100).optional(),
  /** Only doctors with at least one bookable slot on this clinic-local date. */
  availableOn: clinicDateSchema.optional(),
});
export type DoctorListQuery = z.infer<typeof doctorListQuerySchema>;

export const doctorReviewSchema = z.object({
  id: z.string(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().nullable(),
  /** Shortened for privacy, e.g. "Nguyễn V. A." */
  patientName: z.string(),
  createdAt: z.string(),
});
export type DoctorReview = z.infer<typeof doctorReviewSchema>;
