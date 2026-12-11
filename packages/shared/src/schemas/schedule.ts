import { z } from 'zod';
import { clinicDateSchema, timeOfDaySchema } from './common';

/** Slot lengths a doctor may choose (minutes). */
export const SLOT_DURATIONS = [15, 20, 30, 45, 60] as const;

/** One working shift in clinic-local time; 0 = Sunday ... 6 = Saturday. */
export const weeklyShiftSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: timeOfDaySchema,
    endTime: timeOfDaySchema,
  })
  .refine((s) => s.startTime < s.endTime, {
    path: ['endTime'],
    message: 'Giờ kết thúc phải sau giờ bắt đầu',
  });
export type WeeklyShift = z.infer<typeof weeklyShiftSchema>;

/** PUT /doctor/schedule/weekly replaces the whole set. */
export const weeklyScheduleSchema = z
  .object({ shifts: z.array(weeklyShiftSchema).max(42) })
  .superRefine(({ shifts }, ctx) => {
    for (let i = 0; i < shifts.length; i++) {
      for (let j = i + 1; j < shifts.length; j++) {
        const a = shifts[i]!;
        const b = shifts[j]!;
        if (a.dayOfWeek === b.dayOfWeek && a.startTime < b.endTime && b.startTime < a.endTime) {
          ctx.addIssue({
            code: 'custom',
            path: ['shifts', j],
            message: 'Các ca làm việc trong cùng một ngày không được chồng lên nhau',
          });
        }
      }
    }
  });
export type WeeklyScheduleInput = z.infer<typeof weeklyScheduleSchema>;

/** Day off (no times) or a partial absence (both times). */
export const scheduleExceptionCreateSchema = z
  .object({
    date: clinicDateSchema,
    startTime: timeOfDaySchema.optional(),
    endTime: timeOfDaySchema.optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((v) => (v.startTime === undefined) === (v.endTime === undefined), {
    path: ['endTime'],
    message: 'Cần nhập cả giờ bắt đầu và giờ kết thúc, hoặc để trống cả hai (nghỉ cả ngày)',
  })
  .refine((v) => !v.startTime || !v.endTime || v.startTime < v.endTime, {
    path: ['endTime'],
    message: 'Giờ kết thúc phải sau giờ bắt đầu',
  });
export type ScheduleExceptionCreateInput = z.infer<typeof scheduleExceptionCreateSchema>;

export const scheduleExceptionSchema = z.object({
  id: z.string(),
  date: clinicDateSchema,
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  reason: z.string().nullable(),
});
export type ScheduleException = z.infer<typeof scheduleExceptionSchema>;

export const doctorProfileUpdateSchema = z
  .object({
    title: z.string().trim().min(2).max(50),
    bio: z.string().trim().max(2000).nullable(),
    /** VND, whole thousands. */
    consultationFee: z
      .number()
      .int()
      .min(0)
      .max(10_000_000)
      .refine((v) => v % 1000 === 0, 'Phí khám phải là bội số của 1.000đ'),
    slotDurationMin: z
      .number()
      .int()
      .refine((v) => (SLOT_DURATIONS as readonly number[]).includes(v), 'Thời lượng không hợp lệ'),
    isAcceptingBookings: z.boolean(),
  })
  .partial();
export type DoctorProfileUpdateInput = z.infer<typeof doctorProfileUpdateSchema>;

/**
 * `details` of 409 SCHEDULE_CONFLICTS_APPOINTMENTS: CONFIRMED visits that have not started and
 * fit the current weekly schedule and slot length but would not fit the requested ones. They
 * must be cancelled (refunded 100%) before the change is saved.
 */
export const scheduleConflictSchema = z.object({
  appointmentId: z.string(),
  code: z.string(),
  startAt: z.string(),
  endAt: z.string(),
});
export type ScheduleConflict = z.infer<typeof scheduleConflictSchema>;

export const scheduleConflictDetailsSchema = z.object({
  conflicts: z.array(scheduleConflictSchema),
});
export type ScheduleConflictDetails = z.infer<typeof scheduleConflictDetailsSchema>;
