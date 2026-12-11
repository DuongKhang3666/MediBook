import { AppointmentStatus, PaymentProvider, PaymentStatus } from '@prisma/client';
import {
  type AppointmentPaymentRow,
  type AppointmentRow,
  pickAppointmentPayment,
  toAppointment,
  toStaffAppointment,
} from './appointment.mapper';

const now = new Date('2026-12-15T02:00:00.000Z');
const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000);

function row(overrides: Partial<AppointmentRow> = {}): AppointmentRow {
  return {
    id: 'a1',
    code: 'MB-ABC123',
    status: AppointmentStatus.CONFIRMED,
    slotId: 's1',
    priceAtBooking: 300_000,
    reason: null,
    holdExpiresAt: null,
    confirmedAt: now,
    checkedInAt: null,
    completedAt: null,
    cancelledAt: null,
    cancelReason: null,
    doctorNotes: null,
    createdAt: now,
    slot: { startAt: inHours(48), endAt: inHours(48.5) },
    doctor: {
      id: 'd1',
      title: 'BS',
      user: { fullName: 'BS A', avatarUrl: null },
      specialty: { name: 'Nội' },
    },
    payments: [{ amount: 300_000, refundedAmount: 0 }],
    review: null,
    ...overrides,
  };
}

const patientView = { viewerIsPatient: true, now, fullRefundHours: 24 };

describe('appointment mapper', () => {
  it('adds the cancellation preview for the owner only', () => {
    expect(toAppointment(row(), patientView).cancellation).toEqual({
      allowed: true,
      refundAmount: 300_000,
    });
    expect(
      toAppointment(row({ slot: { startAt: inHours(5), endAt: inHours(5.5) } }), patientView)
        .cancellation,
    ).toEqual({ allowed: true, refundAmount: 0 });
    expect(
      toAppointment(row(), { ...patientView, viewerIsPatient: false }).cancellation,
    ).toBeNull();
    expect(toAppointment(row()).cancellation).toBeNull();
  });

  it('canReview only for COMPLETED appointments without a review', () => {
    expect(toAppointment(row()).canReview).toBe(false);
    expect(toAppointment(row({ status: AppointmentStatus.COMPLETED })).canReview).toBe(true);
    expect(
      toAppointment(row({ status: AppointmentStatus.COMPLETED, review: { id: 'r1' } })).canReview,
    ).toBe(false);
  });

  it('staff view carries the patient and no patient-only hints', () => {
    const staff = toStaffAppointment({
      ...row({ doctorNotes: 'Tái khám sau 2 tuần' }),
      patient: {
        id: 'p1',
        dateOfBirth: new Date('1990-05-04T00:00:00.000Z'),
        gender: 'FEMALE',
        allergies: null,
        user: { fullName: 'Nguyễn Thị B', phone: '0900000000' },
      },
    });
    expect(staff.patient).toEqual({
      id: 'p1',
      fullName: 'Nguyễn Thị B',
      phone: '0900000000',
      dateOfBirth: '1990-05-04',
      gender: 'FEMALE',
      allergies: null,
    });
    expect(staff.doctorNotes).toBe('Tái khám sau 2 tuần');
    expect(staff).not.toHaveProperty('cancellation');
    expect(staff).not.toHaveProperty('canReview');
  });
});

describe('pickAppointmentPayment', () => {
  const pay = (id: string, status: PaymentStatus): AppointmentPaymentRow => ({
    id,
    provider: PaymentProvider.DEMO,
    status,
    amount: 300_000,
    refundedAmount: status === PaymentStatus.REFUNDED ? 300_000 : 0,
    paidAt: status === PaymentStatus.FAILED ? null : now,
    failureReason: null,
    createdAt: now,
  });

  it('returns null without payments', () => {
    expect(pickAppointmentPayment([])).toBeNull();
  });

  it('prefers the paid payment over newer failed attempts', () => {
    const picked = pickAppointmentPayment([
      pay('p3', PaymentStatus.FAILED),
      pay('p2', PaymentStatus.SUCCEEDED),
      pay('p1', PaymentStatus.FAILED),
    ]);
    expect(picked).toMatchObject({ id: 'p2', status: 'SUCCEEDED', paidAt: now.toISOString() });
  });

  it('keeps the paid one when a duplicate payment was refunded', () => {
    const picked = pickAppointmentPayment([
      pay('dup', PaymentStatus.REFUNDED),
      pay('p1', PaymentStatus.SUCCEEDED),
    ]);
    expect(picked?.id).toBe('p1');
  });

  it('falls back to the latest attempt', () => {
    const picked = pickAppointmentPayment([
      pay('p2', PaymentStatus.EXPIRED),
      pay('p1', PaymentStatus.FAILED),
    ]);
    expect(picked).toMatchObject({ id: 'p2', paidAt: now.toISOString() });
  });
});
