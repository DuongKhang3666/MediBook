import { Injectable, Logger } from '@nestjs/common';
import { AppointmentStatus, type Payment, PaymentStatus } from '@prisma/client';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AppointmentLifecycleService } from '../booking/appointment-lifecycle.service';
import { Clock } from '../slots/clock';
import { PaymentJobsProducer } from './payment-jobs.producer';
import { type ProviderTxnStatus } from './payment-provider.adapter';
import { PaymentProvidersRegistry } from './payment-providers.registry';
import { PaymentSettlementService, type SettlementInput } from './payment-settlement.service';

const MINUTE = 60_000;
/** SYSTEM_DESIGN 8.2: query payments still PENDING 15 minutes after creation. */
const PENDING_AFTER_MS = 15 * MINUTE;
/** Older PENDING payments are left to a human (admin list) instead of being queried forever. */
const PENDING_MAX_AGE_MS = 7 * 24 * 60 * MINUTE;
/**
 * EXPIRED payments (the hold ended first, SYSTEM_DESIGN 6.6) are re-checked for a while too: the
 * patient may have paid at the gateway right before the link expired and the IPN got lost.
 * Each one is in this window for ~30 minutes, i.e. about 3 runs.
 */
const EXPIRED_WINDOW_MS = 30 * MINUTE;
/** REFUND_PENDING rows this old get their job re-enqueued (no-op while the job exists). */
const REFUND_STALE_MS = 5 * MINUTE;
const BATCH = 100;
/** Abandoned gateway transactions cancelled per run (oldest first is not needed: newest first). */
const CANCEL_BATCH = 25;
/** Gateway-query loops stop after this many consecutive errors (gateway down) ... */
const MAX_CONSECUTIVE_GATEWAY_ERRORS = 5;
/** ... or once a run has spent this long, so a slow gateway cannot pin a worker slot. */
const RUN_BUDGET_MS = 2 * MINUTE;

/**
 * failureReason set on an EXPIRED/FAILED payment once its gateway transaction is known to be
 * void (cancelled by us, or already canceled / missing at the gateway): it is not queried again.
 * A later success still settles normally (and overwrites it).
 */
export const cancelledMarker = (provider: string): string => `${provider}_CANCELED`;

/** Shared by the gateway-query loops of one run. */
class GatewayBudget {
  private readonly deadline = Date.now() + RUN_BUDGET_MS;
  private consecutiveErrors = 0;

  exhausted(): boolean {
    return this.consecutiveErrors >= MAX_CONSECUTIVE_GATEWAY_ERRORS || Date.now() >= this.deadline;
  }
  ok(): void {
    this.consecutiveErrors = 0;
  }
  failed(): void {
    this.consecutiveErrors++;
  }
}

export interface ReconcileSummary {
  expiredHolds: number;
  checked: number;
  applied: number;
  refundsRequeued: number;
  cancelled: number;
}

/** `reconcile-payments` job (SYSTEM_DESIGN 8.2, 9.1). Idempotent; safe to run concurrently. */
@Injectable()
export class PaymentReconcileService {
  private readonly logger = new Logger(PaymentReconcileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    private readonly registry: PaymentProvidersRegistry,
    private readonly settlement: PaymentSettlementService,
    private readonly lifecycle: AppointmentLifecycleService,
    private readonly jobs: PaymentJobsProducer,
  ) {}

  async run(): Promise<ReconcileSummary> {
    const budget = new GatewayBudget();
    const expiredHolds = await this.sweepLostHoldExpiries();
    const { checked, applied } = await this.reconcilePayments(budget);
    const refundsRequeued = await this.requeueRefunds();
    const cancelled = await this.cancelAbandoned(budget);
    const summary = { expiredHolds, checked, applied, refundsRequeued, cancelled };
    if (expiredHolds + applied + refundsRequeued + cancelled > 0) {
      this.logger.log(`reconcile-payments: ${JSON.stringify(summary)}`);
    }
    return summary;
  }

  /**
   * PENDING_PAYMENT holds past holdExpiresAt + GRACE whose `expire-hold` job was lost: run the
   * booking lifecycle's own expiry (it re-checks state under lock and emits slot:released).
   */
  private async sweepLostHoldExpiries(): Promise<number> {
    const cutoff = new Date(
      this.clock.now().getTime() - this.config.get('BOOKING_HOLD_GRACE_SECONDS') * 1000,
    );
    const stale = await this.prisma.appointment.findMany({
      where: { status: AppointmentStatus.PENDING_PAYMENT, holdExpiresAt: { lt: cutoff } },
      select: { id: true },
      orderBy: { holdExpiresAt: 'asc' },
      take: BATCH,
    });
    let expired = 0;
    for (const { id } of stale) {
      try {
        if ((await this.lifecycle.expireHold(id)) === 'EXPIRED') expired++;
      } catch (err) {
        this.logger.error(`expireHold(${id}) failed during reconcile`, err as Error);
      }
    }
    return expired;
  }

  private async reconcilePayments(
    budget: GatewayBudget,
  ): Promise<{ checked: number; applied: number }> {
    const providers = this.registry.available();
    if (providers.length === 0) return { checked: 0, applied: 0 };
    const now = this.clock.now().getTime();
    const settledBefore = new Date(now - PENDING_AFTER_MS);
    const windowStart = new Date(now - PENDING_AFTER_MS - EXPIRED_WINDOW_MS);
    const candidates = await this.prisma.payment.findMany({
      where: {
        provider: { in: providers },
        OR: [
          {
            status: PaymentStatus.PENDING,
            createdAt: { lte: settledBefore, gte: new Date(now - PENDING_MAX_AGE_MS) },
          },
          {
            status: PaymentStatus.EXPIRED,
            expiresAt: { lte: settledBefore },
            // Recently expired by time, or recently moved to EXPIRED (late sweep / early release).
            OR: [{ expiresAt: { gte: windowStart } }, { updatedAt: { gte: windowStart } }],
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: BATCH,
    });

    let applied = 0;
    let checked = 0;
    for (const payment of candidates) {
      if (budget.exhausted()) {
        this.logger.warn(`reconcile-payments stopped early after ${checked} payments`);
        break;
      }
      checked++;
      try {
        if (await this.reconcileOne(payment)) applied++;
        budget.ok();
      } catch (err) {
        budget.failed();
        this.logger.warn(`reconcile ${payment.id} (${payment.txnRef}): ${(err as Error).message}`);
      }
    }
    return { checked, applied };
  }

  /** Applies the gateway's view through the same settlement logic as the IPN. */
  async reconcileOne(payment: Payment): Promise<boolean> {
    const adapter = this.registry.get(payment.provider);
    if (!adapter) return false;
    return this.applyStatus(payment, await adapter.queryTransaction(payment));
  }

  /**
   * Gateways whose transactions do not expire by themselves (Stripe PaymentIntents): void the
   * transaction of payments that ended unpaid, so the patient cannot pay for a slot that may be
   * gone. EXPIRED (hold expired or released): right away. FAILED: only once the hold is over,
   * because the patient may retry another card on the same intent until then. No time window:
   * each one is retried every run until it is void, then marked with `cancelledMarker` and never
   * queried again. Re-queried first: a payment that did succeed is settled like an IPN instead
   * (booked or refunded), never cancelled.
   */
  private async cancelAbandoned(budget: GatewayBudget): Promise<number> {
    const providers = this.registry.available().filter((p) => !!this.registry.get(p)?.cancel);
    if (providers.length === 0) return 0;
    const now = this.clock.now();
    const abandoned = await this.prisma.payment.findMany({
      where: {
        provider: { in: providers },
        providerTxnId: { not: null },
        AND: [
          {
            OR: [
              { status: PaymentStatus.EXPIRED },
              { status: PaymentStatus.FAILED, expiresAt: { lte: now } },
            ],
          },
          {
            OR: [
              { failureReason: null },
              { failureReason: { notIn: providers.map(cancelledMarker) } },
            ],
          },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: CANCEL_BATCH,
    });
    let cancelled = 0;
    for (const payment of abandoned) {
      if (budget.exhausted()) break;
      try {
        if ((await this.cancelIfAbandoned(payment)) === 'CANCELLED') cancelled++;
        budget.ok();
      } catch (err) {
        budget.failed();
        this.logger.warn(`cancel ${payment.id} (${payment.txnRef}): ${(err as Error).message}`);
      }
    }
    return cancelled;
  }

  /**
   * - CANCELLED: we voided it now; VOID: already canceled / missing at the gateway (both marked);
   * - SETTLED: it was paid after all and went through settlement;
   * - SKIPPED: not cancellable right now (e.g. processing) or no cancel support: next run.
   */
  async cancelIfAbandoned(payment: Payment): Promise<'CANCELLED' | 'VOID' | 'SETTLED' | 'SKIPPED'> {
    const adapter = this.registry.get(payment.provider);
    if (!adapter?.cancel) return 'SKIPPED';
    const status = await adapter.queryTransaction(payment);
    if (status.state === 'SUCCEEDED') {
      await this.applyStatus(payment, status);
      return 'SETTLED';
    }
    if (status.cancellable) {
      await adapter.cancel(payment);
      await this.markCancelled(payment);
      return 'CANCELLED';
    }
    if (status.state === 'FAILED' || status.state === 'NOT_FOUND') {
      await this.markCancelled(payment);
      return 'VOID';
    }
    if (status.state === 'REFUNDED' || status.state === 'REFUND_PENDING') {
      this.logger.error(
        `Payment ${payment.id} (${payment.txnRef}) is ${payment.status} here but refunded at the gateway`,
      );
    }
    return 'SKIPPED';
  }

  /** Conditional: a success settled meanwhile moved the payment on and is left untouched. */
  private async markCancelled(payment: Payment): Promise<void> {
    await this.prisma.payment.updateMany({
      where: {
        id: payment.id,
        status: { in: [PaymentStatus.EXPIRED, PaymentStatus.FAILED] },
      },
      data: { failureReason: cancelledMarker(payment.provider) },
    });
  }

  private async applyStatus(payment: Payment, status: ProviderTxnStatus): Promise<boolean> {
    const input = this.toSettlement(payment, status);
    if (!input) return false;
    const result = await this.settlement.settle(payment.id, input);
    if (result.kind === 'AMOUNT_MISMATCH') {
      this.logger.error(`reconcile ${payment.id}: amount mismatch at the gateway, left unchanged`);
    }
    return result.kind === 'APPLIED';
  }

  private toSettlement(payment: Payment, status: ProviderTxnStatus): SettlementInput | null {
    const base = {
      amount: status.amount,
      providerTxnId: status.providerTxnId,
      paidAt: status.paidAt,
      resultCode: status.resultCode,
    };
    switch (status.state) {
      case 'SUCCEEDED':
        return { ...base, outcome: 'SUCCEEDED' };
      case 'FAILED':
        return { ...base, outcome: 'FAILED' };
      case 'PENDING':
      case 'NOT_FOUND':
        // The link died at expiresAt (vnp_ExpireDate): nothing can be paid any more.
        return payment.expiresAt.getTime() + PENDING_AFTER_MS <= this.clock.now().getTime()
          ? { ...base, outcome: 'EXPIRED' }
          : null;
      case 'REFUNDED':
      case 'REFUND_PENDING':
        this.logger.error(
          `Payment ${payment.id} (${payment.txnRef}) is ${payment.status} here but refunded at the gateway`,
        );
        return null;
      case 'UNKNOWN':
        return null;
    }
  }

  /**
   * REFUND_PENDING rows: re-add a missing job (enqueue failed after commit, or the job completed
   * with the refund still pending at the gateway) and retry a job whose attempts ran out on
   * retryable errors. Unrecoverable failures are left for the admin. Counts jobs actually
   * (re)added or retried.
   */
  private async requeueRefunds(): Promise<number> {
    const stale = await this.prisma.payment.findMany({
      where: {
        status: PaymentStatus.REFUND_PENDING,
        updatedAt: { lte: new Date(this.clock.now().getTime() - REFUND_STALE_MS) },
      },
      select: { id: true, amount: true, refundedAmount: true, failureReason: true },
      orderBy: { updatedAt: 'asc' },
      take: BATCH,
    });
    let requeued = 0;
    for (const p of stale) {
      try {
        // TODO(schema): the requested amount is not stored; until partial refunds exist it is the
        // remaining amount.
        const result = await this.jobs.requeueRefund({
          paymentId: p.id,
          amount: p.amount - p.refundedAmount,
          reason: p.failureReason ?? 'RECONCILE',
        });
        if (result === 'ADDED' || result === 'RETRIED') requeued++;
      } catch (err) {
        this.logger.warn(`requeue refund ${p.id}: ${(err as Error).message}`);
      }
    }
    return requeued;
  }
}
