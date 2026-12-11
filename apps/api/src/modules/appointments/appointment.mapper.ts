import {
  type Appointment,
  type AppointmentPatient,
  type AppointmentPayment,
  type StaffAppointment,
} from '@medibook/shared';
import { PaymentStatus, Prisma } from '@prisma/client';
import { cancellationPreview } from './cancellation-policy';

export const appointmentSelect = {
  id: true,
  code: true,
  status: true,
  slotId: true,
  priceAtBooking: true,
  reason: true,
  holdExpiresAt: true,
  confirmedAt: true,
  checkedInAt: true,
  completedAt: true,
  cancelledAt: true,
  cancelReason: true,
  doctorNotes: true,
  createdAt: true,
  slot: { select: { startAt: true, endAt: true } },
  doctor: {
    select: {
      id: true,
      title: true,
      user: { select: { fullName: true, avatarUrl: true } },
      specialty: { select: { name: true } },
    },
  },
  /** For the cancellation preview: what a cancellation now would refund. */
  payments: {
    where: { status: PaymentStatus.SUCCEEDED },
    select: { amount: true, refundedAmount: true },
  },
  /** `canReview`: Review.appointmentId is unique. */
  review: { select: { id: true } },
} satisfies Prisma.AppointmentSelect;

export type AppointmentRow = Prisma.AppointmentGetPayload<{ select: typeof appointmentSelect }>;

/** Who is looking: the cancellation hint is only for the patient who owns the appointment. */
export interface AppointmentViewContext {
  viewerIsPatient: boolean;
  now: Date;
  fullRefundHours: number;
}

/** Without a context (staff views, socket-free internal use) `cancellation` is null. */
export function toAppointment(row: AppointmentRow, view?: AppointmentViewContext): Appointment {
  return {
    ...baseFields(row),
    cancellation: view
      ? cancellationPreview({
          viewerIsPatient: view.viewerIsPatient,
          status: row.status,
          startAt: row.slot.startAt,
          now: view.now,
          fullRefundHours: view.fullRefundHours,
          succeededPayments: row.payments,
        })
      : null,
    canReview: row.status === 'COMPLETED' && row.review === null,
  };
}

export const appointmentPaymentSelect = {
  id: true,
  provider: true,
  status: true,
  amount: true,
  refundedAmount: true,
  paidAt: true,
  failureReason: true,
  createdAt: true,
} satisfies Prisma.PaymentSelect;

export type AppointmentPaymentRow = Prisma.PaymentGetPayload<{
  select: typeof appointmentPaymentSelect;
}>;

/** Money-bearing payments first (paid, then refunding, then refunded), else the latest attempt. */
const PAYMENT_PRIORITY: readonly PaymentStatus[] = [
  PaymentStatus.SUCCEEDED,
  PaymentStatus.REFUND_PENDING,
  PaymentStatus.REFUNDED,
];

/** `rows` newest first. */
export function pickAppointmentPayment(
  rows: readonly AppointmentPaymentRow[],
): AppointmentPayment | null {
  const row =
    PAYMENT_PRIORITY.map((s) => rows.find((r) => r.status === s)).find(Boolean) ?? rows[0];
  if (!row) return null;
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    amount: row.amount,
    refundedAmount: row.refundedAmount,
    paidAt: row.paidAt?.toISOString() ?? null,
    failureReason: row.failureReason,
  };
}

// ---- Staff (doctor / admin) view ----

const patientSelect = {
  id: true,
  dateOfBirth: true,
  gender: true,
  allergies: true,
  user: { select: { fullName: true, phone: true } },
} satisfies Prisma.PatientProfileSelect;

export const staffAppointmentSelect = {
  ...appointmentSelect,
  patient: { select: patientSelect },
} satisfies Prisma.AppointmentSelect;

export type StaffAppointmentRow = Prisma.AppointmentGetPayload<{
  select: typeof staffAppointmentSelect;
}>;

export function toStaffAppointment(row: StaffAppointmentRow): StaffAppointment {
  return { ...baseFields(row), patient: toAppointmentPatient(row.patient) };
}

function toAppointmentPatient(p: StaffAppointmentRow['patient']): AppointmentPatient {
  return {
    id: p.id,
    fullName: p.user.fullName,
    phone: p.user.phone,
    // @db.Date: a calendar date at UTC midnight.
    dateOfBirth: p.dateOfBirth ? p.dateOfBirth.toISOString().slice(0, 10) : null,
    gender: p.gender,
    allergies: p.allergies,
  };
}

function baseFields(row: AppointmentRow): Omit<Appointment, 'cancellation' | 'canReview'> {
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    slotId: row.slotId,
    startAt: row.slot.startAt.toISOString(),
    endAt: row.slot.endAt.toISOString(),
    doctor: {
      id: row.doctor.id,
      fullName: row.doctor.user.fullName,
      title: row.doctor.title,
      avatarUrl: row.doctor.user.avatarUrl,
      specialtyName: row.doctor.specialty.name,
    },
    priceAtBooking: row.priceAtBooking,
    reason: row.reason,
    holdExpiresAt: row.holdExpiresAt?.toISOString() ?? null,
    confirmedAt: row.confirmedAt?.toISOString() ?? null,
    checkedInAt: row.checkedInAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    doctorNotes: row.doctorNotes,
    createdAt: row.createdAt.toISOString(),
  };
}
