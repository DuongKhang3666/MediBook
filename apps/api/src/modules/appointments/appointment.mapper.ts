import { type Appointment } from '@medibook/shared';
import { Prisma } from '@prisma/client';

export const appointmentSelect = {
  id: true,
  code: true,
  status: true,
  slotId: true,
  priceAtBooking: true,
  reason: true,
  holdExpiresAt: true,
  confirmedAt: true,
  cancelledAt: true,
  cancelReason: true,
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
} satisfies Prisma.AppointmentSelect;

export type AppointmentRow = Prisma.AppointmentGetPayload<{ select: typeof appointmentSelect }>;

export function toAppointment(row: AppointmentRow): Appointment {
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
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt.toISOString(),
  };
}
