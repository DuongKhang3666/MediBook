import { AppointmentStatus } from '@prisma/client';
import {
  CancelActor,
  cancellationPreview,
  checkInWindow,
  isWithinCheckInWindow,
  noShowAllowed,
  patientGetsFullRefund,
  patientMayCancel,
  refundAmountFor,
  remainingRefundable,
} from './cancellation-policy';

const HOUR = 3_600_000;
const now = new Date('2026-12-15T02:00:00.000Z');
const at = (hoursFromNow: number) => new Date(now.getTime() + hoursFromNow * HOUR);
const paid = [
  { amount: 300_000, refundedAmount: 0 },
  { amount: 200_000, refundedAmount: 50_000 },
];

describe('cancellation policy (SYSTEM_DESIGN 2.4)', () => {
  it('full refund only at least CANCEL_FULL_REFUND_HOURS ahead (boundary included)', () => {
    expect(patientGetsFullRefund(at(24), now, 24)).toBe(true);
    expect(patientGetsFullRefund(new Date(at(24).getTime() - 1), now, 24)).toBe(false);
    expect(patientGetsFullRefund(at(48), now, 24)).toBe(true);
    expect(patientGetsFullRefund(at(0.5), now, 0)).toBe(true);
  });

  it('refunds what is still refundable on every SUCCEEDED payment', () => {
    expect(remainingRefundable({ amount: 100, refundedAmount: 150 })).toBe(0);
    expect(refundAmountFor(CancelActor.PATIENT, paid, at(25), now, 24)).toBe(450_000);
    expect(refundAmountFor(CancelActor.PATIENT, [], at(25), now, 24)).toBe(0);
  });

  it('a late patient cancellation refunds nothing', () => {
    expect(refundAmountFor(CancelActor.PATIENT, paid, at(23), now, 24)).toBe(0);
  });

  it('clinic-side cancellations always refund in full, even late or after the start', () => {
    expect(refundAmountFor(CancelActor.ADMIN, paid, at(1), now, 24)).toBe(450_000);
    expect(refundAmountFor(CancelActor.ADMIN, paid, at(-2), now, 24)).toBe(450_000);
    expect(refundAmountFor(CancelActor.DOCTOR_DAY_OFF, paid, at(2), now, 24)).toBe(450_000);
  });

  it('the patient may cancel a CONFIRMED appointment until it starts', () => {
    expect(patientMayCancel(AppointmentStatus.CONFIRMED, at(0.1), now)).toBe(true);
    expect(patientMayCancel(AppointmentStatus.CONFIRMED, now, now)).toBe(false);
    for (const s of [
      AppointmentStatus.PENDING_PAYMENT,
      AppointmentStatus.CHECKED_IN,
      AppointmentStatus.COMPLETED,
      AppointmentStatus.CANCELLED,
      AppointmentStatus.EXPIRED,
      AppointmentStatus.NO_SHOW,
    ]) {
      expect(patientMayCancel(s, at(48), now)).toBe(false);
    }
  });

  describe('cancellationPreview', () => {
    const base = {
      viewerIsPatient: true,
      status: AppointmentStatus.CONFIRMED,
      startAt: at(30),
      now,
      fullRefundHours: 24,
      succeededPayments: paid,
    };

    it('shows the refund the patient would get now', () => {
      expect(cancellationPreview(base)).toEqual({ allowed: true, refundAmount: 450_000 });
      expect(cancellationPreview({ ...base, startAt: at(3) })).toEqual({
        allowed: true,
        refundAmount: 0,
      });
    });

    it('is null for other viewers, other statuses and started visits', () => {
      expect(cancellationPreview({ ...base, viewerIsPatient: false })).toBeNull();
      expect(cancellationPreview({ ...base, status: AppointmentStatus.CHECKED_IN })).toBeNull();
      expect(cancellationPreview({ ...base, startAt: at(-0.1) })).toBeNull();
    });
  });
});

describe('doctor transition windows (SYSTEM_DESIGN 6.7)', () => {
  const slot = { startAt: at(2), endAt: at(2.5) };

  it('check-in opens 60 minutes before the start and closes 30 minutes after the end', () => {
    expect(checkInWindow(slot)).toEqual({ from: at(1), to: at(3) });
    expect(isWithinCheckInWindow(slot, at(0.99))).toBe(false);
    expect(isWithinCheckInWindow(slot, at(1))).toBe(true);
    expect(isWithinCheckInWindow(slot, at(2.75))).toBe(true);
    expect(isWithinCheckInWindow(slot, at(3))).toBe(true);
    expect(isWithinCheckInWindow(slot, new Date(at(3).getTime() + 1))).toBe(false);
  });

  it('no-show only once the visit should have started', () => {
    expect(noShowAllowed(slot, at(1.99))).toBe(false);
    expect(noShowAllowed(slot, at(2))).toBe(true);
  });
});
