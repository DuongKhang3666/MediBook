import { Injectable, Logger } from '@nestjs/common';
import { PaymentStatus, type Prisma } from '@prisma/client';
import { UnrecoverableError } from 'bullmq';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DomainEvent, NotificationEventsProducer } from '../notifications/notification-events';
import { type ProcessRefundJobData } from '../../infra/queue/queue.constants';
import { UNRECOVERABLE_PREFIX } from './payment-jobs.producer';
import { PaymentProviderError } from './payment-provider.adapter';
import { PaymentProvidersRegistry } from './payment-providers.registry';
import { PAYMENT_TX_OPTIONS, PaymentSettlementService } from './payment-settlement.service';

export type RequestRefundOutcome = 'REQUESTED' | 'ALREADY_REQUESTED' | 'NOT_REFUNDABLE';
/** PENDING: the gateway accepted the refund but has not completed it; the payment stays
 * REFUND_PENDING (the webhook or a later job run marks it REFUNDED). */
export type ProcessRefundOutcome = 'REFUNDED' | 'PENDING' | 'NOOP';

/** Marked so the reconcile sweep can tell "retry cannot help" from "attempts ran out". */
const unrecoverable = (message: string) =>
  new UnrecoverableError(`${UNRECOVERABLE_PREFIX}${message}`);

/** Refunds (SYSTEM_DESIGN 8.6): request (SUCCEEDED -> REFUND_PENDING) and the `process-refund` job. */
@Injectable()
export class PaymentRefundsService {
  private readonly logger = new Logger(PaymentRefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: PaymentProvidersRegistry,
    private readonly settlement: PaymentSettlementService,
    private readonly events: NotificationEventsProducer,
  ) {}

  /**
   * For the cancellation flow (booking side): SUCCEEDED -> REFUND_PENDING (conditional, under the
   * Payment row lock) and enqueue `process-refund` after commit. `amount` is VND, 1..remaining.
   * Call it outside any transaction that holds Appointment/Slot locks (lock order Payment first),
   * or pass nothing but ids around and call it after your own commit.
   */
  async requestRefund(
    paymentId: string,
    amount: number,
    reason: string,
  ): Promise<RequestRefundOutcome> {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error(`Invalid refund amount ${amount}`);
    }
    const outcome = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { status: PaymentStatus; amount: number; refundedAmount: number }[]
      >`SELECT status::text AS status, amount, "refundedAmount" FROM "Payment"
        WHERE id = ${paymentId} FOR UPDATE`;
      const p = rows[0];
      if (!p) return 'NOT_REFUNDABLE' as const;
      if (p.status === PaymentStatus.REFUND_PENDING) return 'ALREADY_REQUESTED' as const;
      if (p.status !== PaymentStatus.SUCCEEDED) return 'NOT_REFUNDABLE' as const;
      if (amount > p.amount - p.refundedAmount) {
        throw new Error(`Refund ${amount} exceeds the refundable amount of payment ${paymentId}`);
      }
      await tx.payment.update({
        where: { id: paymentId },
        data: { status: PaymentStatus.REFUND_PENDING, failureReason: reason.slice(0, 120) },
      });
      return 'REQUESTED' as const;
    }, PAYMENT_TX_OPTIONS);

    if (outcome === 'REQUESTED') {
      await this.settlement.enqueueRefund({ paymentId, amount, reason });
      await this.events.publish({ event: DomainEvent.REFUND_REQUESTED, paymentId });
      await this.settlement.notifyPaymentUpdated(paymentId);
    }
    return outcome;
  }

  /**
   * Transaction variant of `requestRefund` for flows that change the appointment in the same
   * transaction (cancellation), so the status change and the refund request commit together.
   * Lock order Payment -> Appointment -> Slot: the caller must hold this Payment row lock before
   * it locks the Appointment (e.g. `lockPaymentsOf` first); this method then re-takes the same
   * lock, which is a no-op. Called first, it takes the lock itself.
   * SUCCEEDED -> REFUND_PENDING, conditional. Returns false when the payment is not SUCCEEDED.
   * After commit the caller must call `afterRefundMarked` (enqueue + payment:updated). No
   * REFUND_REQUESTED event: the caller announces the refund with its own domain event.
   */
  async markRefundPendingInTx(
    tx: Prisma.TransactionClient,
    paymentId: string,
    amount: number,
    reason: string,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error(`Invalid refund amount ${amount}`);
    }
    const rows = await tx.$queryRaw<
      { status: PaymentStatus; amount: number; refundedAmount: number }[]
    >`SELECT status::text AS status, amount, "refundedAmount" FROM "Payment"
      WHERE id = ${paymentId} FOR UPDATE`;
    const p = rows[0];
    if (!p || p.status !== PaymentStatus.SUCCEEDED) return false;
    if (amount > p.amount - p.refundedAmount) {
      throw new Error(`Refund ${amount} exceeds the refundable amount of payment ${paymentId}`);
    }
    const { count } = await tx.payment.updateMany({
      where: { id: paymentId, status: PaymentStatus.SUCCEEDED },
      data: { status: PaymentStatus.REFUND_PENDING, failureReason: reason.slice(0, 120) },
    });
    return count === 1;
  }

  /**
   * Post-commit half of `markRefundPendingInTx`. Never throws: a lost enqueue is re-added by the
   * reconcile sweep (REFUND_PENDING without a live job).
   */
  async afterRefundMarked(refund: { paymentId: string; amount: number; reason: string }) {
    await this.settlement.enqueueRefund(refund);
    await this.settlement.notifyPaymentUpdated(refund.paymentId);
  }

  /**
   * `process-refund` job. Re-reads the payment (9.2), then always asks the gateway first whether
   * an earlier attempt went through (a lost answer, a stalled run, a re-enqueued job), so the
   * money is never refunded twice. Throws to retry; `UnrecoverableError` (message prefixed with
   * UNRECOVERABLE_PREFIX) when retrying cannot help.
   */
  async processRefund(data: ProcessRefundJobData): Promise<ProcessRefundOutcome> {
    const payment = await this.prisma.payment.findUnique({ where: { id: data.paymentId } });
    if (!payment || payment.status !== PaymentStatus.REFUND_PENDING) return 'NOOP';
    const adapter = this.registry.get(payment.provider);
    if (!adapter) throw new Error(`Provider ${payment.provider} is not configured`);

    let status;
    try {
      status = await adapter.queryTransaction(payment);
    } catch (err) {
      if (err instanceof PaymentProviderError && !err.retryable) throw unrecoverable(err.message);
      throw err;
    }
    if (status.state === 'REFUNDED') {
      await this.markRefunded(payment.id, data.amount);
      return 'REFUNDED';
    }
    if (status.state === 'REFUND_PENDING') return 'PENDING';

    let result;
    try {
      result = await adapter.refund(payment, data.amount, data.reason);
    } catch (err) {
      if (err instanceof PaymentProviderError && !err.retryable) {
        throw unrecoverable(err.message);
      }
      throw err;
    }
    if (!result.ok) {
      const message = `Refund of payment ${payment.id} (${payment.txnRef}) rejected: code ${result.resultCode}`;
      if (!result.retryable) throw unrecoverable(message);
      throw new Error(message);
    }
    if (result.pending) {
      this.logger.log(`Refund of payment ${payment.id} accepted, pending at ${payment.provider}`);
      return 'PENDING';
    }
    await this.markRefunded(payment.id, data.amount);
    return 'REFUNDED';
  }

  /** REFUND_PENDING -> REFUNDED (conditional). TODO(phase-5): refund email + notification. */
  private async markRefunded(paymentId: string, amount: number): Promise<void> {
    const { count } = await this.prisma.payment.updateMany({
      where: { id: paymentId, status: PaymentStatus.REFUND_PENDING },
      data: { status: PaymentStatus.REFUNDED, refundedAmount: { increment: amount } },
    });
    if (count === 1) {
      this.logger.log(`Payment ${paymentId} refunded (${amount} VND)`);
      await this.events.publish({ event: DomainEvent.PAYMENT_REFUNDED, paymentId });
      await this.settlement.notifyPaymentUpdated(paymentId);
    }
  }
}
