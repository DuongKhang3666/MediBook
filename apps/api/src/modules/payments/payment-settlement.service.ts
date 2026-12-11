import { Injectable, Logger } from '@nestjs/common';
import { AppointmentStatus, PaymentProvider, PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AppointmentLifecycleService } from '../booking/appointment-lifecycle.service';
import { lockPatient } from '../booking/booking-locks';
import { AdminAlertKind, AdminAlertsService } from '../notifications/admin-alerts.service';
import { DomainEvent, NotificationEventsProducer } from '../notifications/notification-events';
import { RealtimeEmitter } from '../realtime/realtime-emitter';
import { Clock } from '../slots/clock';
import { PaymentJobsProducer } from './payment-jobs.producer';

type Tx = Prisma.TransactionClient;

export const PAYMENT_TX_OPTIONS = { maxWait: 5_000, timeout: 15_000 } as const;

/** Why a paid payment is being refunded (stored in Payment.failureReason). */
export type RefundReason =
  'SLOT_CONFLICT' | 'SLOT_IN_PAST' | 'DUPLICATE_PAYMENT' | 'APPOINTMENT_OVERLAP';

/**
 * A gateway result for one payment, from an IPN/webhook or from reconciliation:
 * - SUCCEEDED: paid `amount` VND.
 * - FAILED: the gateway closed the transaction unpaid.
 * - EXPIRED (reconciliation only): nothing was paid and the payment link has expired.
 * - REFUNDED (webhook, e.g. Stripe charge.refunded): `amount` is the total refunded so far.
 */
export interface SettlementInput {
  outcome: 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'REFUNDED';
  amount: number | null;
  providerTxnId: string | null;
  paidAt: Date | null;
  resultCode: string;
}

/** IPN/webhook delivery to record for idempotency (`WebhookEvent @@unique([provider, eventKey])`). */
export interface SettlementEvent {
  provider: PaymentProvider;
  eventKey: string;
  payload: Record<string, string>;
}

/**
 * - APPLIED: the payment changed state (side effects ran after commit).
 * - UNCHANGED: valid, nothing to change (e.g. a failure report for an already EXPIRED payment).
 * - DUPLICATE: this event, or the same result, was already applied.
 * - AMOUNT_MISMATCH: a success whose amount differs from Payment.amount; nothing changed.
 * - NOT_FOUND: no such payment.
 */
export type SettlementResult =
  | { kind: 'APPLIED'; status: PaymentStatus; refundReason: RefundReason | null }
  | { kind: 'UNCHANGED' | 'DUPLICATE' | 'AMOUNT_MISMATCH' | 'NOT_FOUND' };

interface LockedPayment {
  id: string;
  status: PaymentStatus;
  provider: PaymentProvider;
  amount: number;
  refundedAmount: number;
  appointmentId: string;
  txnRef: string;
}

interface TxOutcome {
  result: SettlementResult;
  /** Post-commit work. */
  confirmedAppointmentId?: string;
  refund?: { paymentId: string; amount: number; reason: RefundReason };
  /** Admin alert message: the payment was refunded at the gateway outside MediBook. */
  externalRefundAlert?: string;
}

/** A paid payment: a second success report for it is a duplicate. */
const PAID: ReadonlySet<PaymentStatus> = new Set([
  PaymentStatus.SUCCEEDED,
  PaymentStatus.REFUND_PENDING,
  PaymentStatus.REFUNDED,
]);

/**
 * The only place where gateway results change Payment state (SYSTEM_DESIGN 6.5, 6.8, 8.5), shared
 * by every provider's IPN/webhook and by `reconcile-payments`.
 *
 * Transaction: for a success, the patient's advisory lock first (the hold path takes it first
 * too, then Payment -> Appointment -> Slot), so a concurrent hold/confirm of the same patient is
 * serialised with the overlap check. Then `Payment FOR UPDATE` (global lock order Payment ->
 * Appointment -> Slot, booking-locks.ts), then the WebhookEvent insert (ON CONFLICT DO NOTHING: a concurrent duplicate
 * waits on the payment lock, then sees the committed event), then `confirmInTx`. A success whose
 * slot is gone (or in the past), or for an appointment another payment already confirmed, goes
 * straight to REFUND_PENDING and a `process-refund` job is enqueued after commit.
 * Accepts success for PENDING, EXPIRED and FAILED payments: the gateway took the money, so it is
 * either booked or refunded, never ignored.
 */
@Injectable()
export class PaymentSettlementService {
  private readonly logger = new Logger(PaymentSettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly lifecycle: AppointmentLifecycleService,
    private readonly jobs: PaymentJobsProducer,
    private readonly emitter: RealtimeEmitter,
    private readonly events: NotificationEventsProducer,
    private readonly alerts: AdminAlertsService,
  ) {}

  async settle(
    paymentId: string,
    input: SettlementInput,
    event?: SettlementEvent,
  ): Promise<SettlementResult> {
    const now = this.clock.now();
    const outcome = await this.prisma.$transaction(
      (tx) => this.settleTx(tx, paymentId, input, event, now),
      PAYMENT_TX_OPTIONS,
    );

    const { result } = outcome;
    if (result.kind !== 'APPLIED') return result;
    // After commit. Each step is best effort and safe to repeat.
    if (outcome.confirmedAppointmentId) {
      await this.lifecycle.afterConfirmed(outcome.confirmedAppointmentId);
    }
    if (outcome.refund) {
      await this.enqueueRefund(outcome.refund);
      await this.events.publish({ event: DomainEvent.REFUND_REQUESTED, paymentId });
    }
    if (outcome.externalRefundAlert) {
      await this.alerts.notifyAdmins(
        AdminAlertKind.EXTERNAL_REFUND,
        paymentId,
        outcome.externalRefundAlert,
      );
    }
    if (result.status === PaymentStatus.REFUNDED) {
      await this.events.publish({ event: DomainEvent.PAYMENT_REFUNDED, paymentId });
    }
    await this.notifyPaymentUpdated(paymentId);
    return result;
  }

  /** Enqueue `process-refund`; on failure the reconcile sweep re-enqueues REFUND_PENDING rows. */
  async enqueueRefund(refund: { paymentId: string; amount: number; reason: string }) {
    try {
      await this.jobs.enqueueRefund(refund);
    } catch (err) {
      this.logger.error(
        `Failed to enqueue refund for payment ${refund.paymentId}; reconcile will retry`,
        err as Error,
      );
    }
  }

  /** `payment:updated` to the patient (SYSTEM_DESIGN 7.1). Never throws. */
  async notifyPaymentUpdated(paymentId: string): Promise<void> {
    try {
      const p = await this.prisma.payment.findUnique({
        where: { id: paymentId },
        select: {
          id: true,
          status: true,
          appointmentId: true,
          appointment: { select: { patient: { select: { userId: true } } } },
        },
      });
      if (!p) return;
      this.emitter.paymentUpdated(p.appointment.patient.userId, {
        appointmentId: p.appointmentId,
        paymentId: p.id,
        status: p.status,
      });
    } catch (err) {
      this.logger.warn(`payment:updated for ${paymentId} failed: ${(err as Error).message}`);
    }
  }

  private async settleTx(
    tx: Tx,
    paymentId: string,
    input: SettlementInput,
    event: SettlementEvent | undefined,
    now: Date,
  ): Promise<TxOutcome> {
    if (input.outcome === 'SUCCEEDED') {
      // patientId never changes, so reading it before any lock is safe. Taking the advisory lock
      // before the Payment row keeps the order identical to the hold path (advisory -> Payment ->
      // Appointment -> Slot); nothing takes this advisory lock after a Payment row lock.
      const owner = await tx.payment.findUnique({
        where: { id: paymentId },
        select: { appointment: { select: { patientId: true } } },
      });
      if (owner) {
        await lockPatient(tx, owner.appointment.patientId);
      }
    }
    const rows = await tx.$queryRaw<LockedPayment[]>`
      SELECT id, status::text AS status, provider::text AS provider, amount, "refundedAmount",
             "appointmentId", "txnRef"
      FROM "Payment" WHERE id = ${paymentId} FOR UPDATE`;
    const p = rows[0];
    if (!p) return { result: { kind: 'NOT_FOUND' } };

    // Integer compare against the stored amount, before anything is recorded or changed.
    if (input.outcome === 'SUCCEEDED' && input.amount !== p.amount) {
      this.logger.error(
        `Amount mismatch for payment ${p.id} (${p.txnRef}): gateway ${input.amount ?? 'invalid'} VND, expected ${p.amount} VND`,
      );
      return { result: { kind: 'AMOUNT_MISMATCH' } };
    }

    if (event) {
      const { count } = await tx.webhookEvent.createMany({
        data: [
          {
            provider: event.provider,
            eventKey: event.eventKey,
            signatureValid: true,
            payload: event.payload,
            processedAt: now,
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) return { result: { kind: 'DUPLICATE' } };
    }

    switch (input.outcome) {
      case 'SUCCEEDED':
        return this.applySuccess(tx, p, input, now);
      case 'FAILED':
        return this.applyFailure(tx, p, input);
      case 'EXPIRED':
        return this.applyExpired(tx, p);
      case 'REFUNDED':
        return this.applyRefunded(tx, p, input);
    }
  }

  private async applySuccess(
    tx: Tx,
    p: LockedPayment,
    input: SettlementInput,
    now: Date,
  ): Promise<TxOutcome> {
    if (PAID.has(p.status)) return { result: { kind: 'DUPLICATE' } };

    const appt = await tx.appointment.findUniqueOrThrow({
      where: { id: p.appointmentId },
      select: { patientId: true, slot: { select: { startAt: true, endAt: true } } },
    });
    let refundReason: RefundReason | null = null;
    let confirmed = false;
    if (appt.slot.startAt <= now) {
      // Late IPN after the visit time: never confirm a past appointment; refund instead.
      refundReason = 'SLOT_IN_PAST';
    } else if (await this.hasOverlap(tx, p.appointmentId, appt)) {
      // Late success for an expired hold while the patient booked another visit at the same
      // time (same rule as hold.service): refund, the appointment stays as it is.
      refundReason = 'APPOINTMENT_OVERLAP';
    } else {
      const outcome = await this.lifecycle.confirmInTx(tx, p.appointmentId);
      if (outcome === 'CONFIRMED') confirmed = true;
      // Another payment of this appointment confirmed it first (patient paid twice: 8.5.5).
      else if (outcome === 'ALREADY_CONFIRMED') refundReason = 'DUPLICATE_PAYMENT';
      else refundReason = 'SLOT_CONFLICT';
    }

    const status = refundReason ? PaymentStatus.REFUND_PENDING : PaymentStatus.SUCCEEDED;
    await tx.payment.update({
      where: { id: p.id },
      data: {
        status,
        paidAt: input.paidAt ?? now,
        ...(input.providerTxnId ? { providerTxnId: input.providerTxnId } : {}),
        failureReason: refundReason,
      },
    });
    if (refundReason) {
      this.logger.warn(
        `Payment ${p.id} (${p.txnRef}) succeeded but cannot book (${refundReason}): refunding`,
      );
    }
    return {
      result: { kind: 'APPLIED', status, refundReason },
      confirmedAppointmentId: confirmed ? p.appointmentId : undefined,
      refund: refundReason
        ? { paymentId: p.id, amount: p.amount - p.refundedAmount, reason: refundReason }
        : undefined,
    };
  }

  /** Another CONFIRMED/CHECKED_IN appointment of the patient overlapping [startAt, endAt). */
  private async hasOverlap(
    tx: Tx,
    appointmentId: string,
    appt: { patientId: string; slot: { startAt: Date; endAt: Date } },
  ): Promise<boolean> {
    const overlap = await tx.appointment.findFirst({
      where: {
        id: { not: appointmentId },
        patientId: appt.patientId,
        status: { in: [AppointmentStatus.CONFIRMED, AppointmentStatus.CHECKED_IN] },
        slot: { startAt: { lt: appt.slot.endAt }, endAt: { gt: appt.slot.startAt } },
      },
      select: { id: true },
    });
    return overlap !== null;
  }

  private async applyFailure(tx: Tx, p: LockedPayment, input: SettlementInput): Promise<TxOutcome> {
    if (p.status === PaymentStatus.FAILED) return { result: { kind: 'DUPLICATE' } };
    if (PAID.has(p.status)) {
      this.logger.warn(`Failure report for paid payment ${p.id} (${p.txnRef}) ignored`);
      return { result: { kind: 'DUPLICATE' } };
    }
    // EXPIRED stays EXPIRED: the hold already ended, the failure adds nothing.
    if (p.status !== PaymentStatus.PENDING) return { result: { kind: 'UNCHANGED' } };
    const { count } = await tx.payment.updateMany({
      where: { id: p.id, status: PaymentStatus.PENDING },
      data: {
        status: PaymentStatus.FAILED,
        failureReason: `${p.provider}_${input.resultCode}`.slice(0, 120),
        ...(input.providerTxnId ? { providerTxnId: input.providerTxnId } : {}),
      },
    });
    if (count !== 1) return { result: { kind: 'UNCHANGED' } };
    return { result: { kind: 'APPLIED', status: PaymentStatus.FAILED, refundReason: null } };
  }

  /**
   * The gateway reports refunds totalling `amount`. Fully refunded -> REFUNDED (whether our
   * `process-refund` job or someone in the gateway dashboard started it); partial -> only
   * refundedAmount grows. The process-refund job's own REFUND_PENDING -> REFUNDED is conditional,
   * so whichever lands second changes nothing.
   */
  private async applyRefunded(
    tx: Tx,
    p: LockedPayment,
    input: SettlementInput,
  ): Promise<TxOutcome> {
    const total = input.amount;
    if (total === null || total <= 0 || total > p.amount) {
      this.logger.error(`Refund report for ${p.id} with invalid total ${total ?? 'null'} VND`);
      return { result: { kind: 'AMOUNT_MISMATCH' } };
    }
    if (!PAID.has(p.status)) {
      // A refund of a payment we never saw succeed: the success event is missing. Leave it to
      // reconciliation / an admin rather than guess.
      this.logger.error(`Refund report for ${p.id} (${p.txnRef}) in status ${p.status}; ignored`);
      return { result: { kind: 'UNCHANGED' } };
    }
    const full = total >= p.amount;
    if (p.status === PaymentStatus.REFUNDED && total <= p.refundedAmount) {
      return { result: { kind: 'DUPLICATE' } };
    }
    if (!full && total <= p.refundedAmount) return { result: { kind: 'DUPLICATE' } };
    if (!full && p.status === PaymentStatus.REFUND_PENDING) {
      // A partial gateway refund while our own refund job is pending: recording it here would be
      // counted again when the job marks the payment REFUNDED. The job's refund then exceeds the
      // remaining amount, fails as non-retryable and lands in [ADMIN ACTION REQUIRED].
      this.logger.error(`Partial gateway refund of ${p.id} while REFUND_PENDING; left to admin`);
      return { result: { kind: 'UNCHANGED' } };
    }
    let externalRefundAlert: string | undefined;
    if (p.status === PaymentStatus.SUCCEEDED && full) {
      // Refunded outside our flow (e.g. Stripe dashboard): the appointment is not touched here.
      // failureReason stays null, which is how the admin "needs attention" filter finds it.
      const appt = await tx.appointment.findUnique({
        where: { id: p.appointmentId },
        select: { code: true, status: true },
      });
      externalRefundAlert = `Giao dịch ${p.txnRef} đã được hoàn toàn bộ ngay trên cổng ${p.provider}, ngoài MediBook. Lịch hẹn ${appt?.code ?? p.appointmentId} vẫn ở trạng thái ${appt?.status ?? 'không rõ'}: cần kiểm tra và huỷ nếu cần.`;
    }
    const status = full ? PaymentStatus.REFUNDED : p.status;
    await tx.payment.update({
      where: { id: p.id },
      data: { status, refundedAmount: Math.max(total, p.refundedAmount) },
    });
    return { result: { kind: 'APPLIED', status, refundReason: null }, externalRefundAlert };
  }

  private async applyExpired(tx: Tx, p: LockedPayment): Promise<TxOutcome> {
    if (p.status !== PaymentStatus.PENDING) return { result: { kind: 'UNCHANGED' } };
    await tx.payment.update({ where: { id: p.id }, data: { status: PaymentStatus.EXPIRED } });
    return { result: { kind: 'APPLIED', status: PaymentStatus.EXPIRED, refundReason: null } };
  }
}
