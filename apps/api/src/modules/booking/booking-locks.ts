import { PaymentStatus, type Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/*
 * Global row-lock order for booking transactions: Payment -> Appointment -> Slot.
 * The payments module's IPN/webhook transaction locks `Payment ... FOR UPDATE` first and then
 * calls `confirmInTx` (Appointment FOR UPDATE, then Slot UPDATE). Every other transaction that
 * touches the same rows (release, replacement, stale cleanup, expiry) must lock in the same
 * order, otherwise a racing IPN deadlocks it (40P01). So: lock the appointment's payments with
 * `lockPaymentsOf` BEFORE the conditional Appointment update, and take Slot locks last.
 */

/**
 * Per-patient advisory lock (transaction-scoped). Serialises everything that creates or settles
 * a patient's holds: the hold transaction and the payments module's settlement path. Both must
 * use this helper so the key derivation stays identical.
 */
export async function lockPatient(tx: Tx, patientId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`hold:${patientId}`}, 0))`;
}

/**
 * Per-doctor advisory lock (transaction-scoped) for everything that derives slots from the
 * doctor's schedule: slot generation/regeneration, the freed-slot decision of a cancellation and
 * the schedule-conflict check of a weekly schedule / slot length change.
 */
export async function lockDoctorSlots(tx: Tx, doctorId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`slots:${doctorId}`}, 0))`;
}

/** `SELECT ... FOR UPDATE` on every payment of these appointments (ordered, to avoid deadlocks). */
export async function lockPaymentsOf(tx: Tx, appointmentIds: readonly string[]): Promise<void> {
  if (appointmentIds.length === 0) return;
  await tx.$queryRaw`
    SELECT id FROM "Payment" WHERE "appointmentId" = ANY(${[...appointmentIds]})
    ORDER BY id FOR UPDATE`;
}

/**
 * PENDING payments of appointments whose hold ended become EXPIRED (SYSTEM_DESIGN 6.8).
 * Call after `lockPaymentsOf` and the Appointment transition, in the same transaction.
 */
export async function expirePendingPayments(
  tx: Tx,
  appointmentIds: readonly string[],
): Promise<void> {
  if (appointmentIds.length === 0) return;
  await tx.payment.updateMany({
    where: { appointmentId: { in: [...appointmentIds] }, status: PaymentStatus.PENDING },
    data: { status: PaymentStatus.EXPIRED },
  });
}
