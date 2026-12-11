import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminPayment,
  type AdminPaymentsQuery,
  type AdminRefundInput,
  ErrorCode,
  type PaginationMeta,
} from '@medibook/shared';
import { AppointmentStatus, PaymentStatus, type Prisma } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { clinicDayRangeUtc } from '../../common/time/clinic-time';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  ADMIN_ALERT_KEY_PREFIX,
  paymentIdFromAlertKey,
} from '../notifications/admin-alerts.service';
import { LATE_CANCEL_NO_REFUND } from '../appointments/appointment-cancellation.service';
import { PaymentRefundsService } from '../payments/payment-refunds.service';
import { type Actor } from './admin-catalog.service';

/** A refund still pending after this long needs a human. */
const STUCK_REFUND_MS = 60 * 60_000;
/** How far back admin alerts mark a REFUND_PENDING payment as needing attention at once. */
const ALERT_LOOKBACK_MS = 30 * 24 * 60 * 60_000;

const paymentSelect = {
  id: true,
  appointmentId: true,
  provider: true,
  status: true,
  amount: true,
  refundedAmount: true,
  txnRef: true,
  providerTxnId: true,
  failureReason: true,
  paidAt: true,
  createdAt: true,
  appointment: {
    select: { code: true, patient: { select: { user: { select: { fullName: true } } } } },
  },
} satisfies Prisma.PaymentSelect;
type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

const toAdminPayment = (p: PaymentRow): AdminPayment => ({
  id: p.id,
  appointmentId: p.appointmentId,
  appointmentCode: p.appointment.code,
  patientName: p.appointment.patient.user.fullName,
  provider: p.provider,
  status: p.status,
  amount: p.amount,
  refundedAmount: p.refundedAmount,
  txnRef: p.txnRef,
  providerTxnId: p.providerTxnId,
  failureReason: p.failureReason,
  paidAt: p.paidAt?.toISOString() ?? null,
  createdAt: p.createdAt.toISOString(),
});

@Injectable()
export class AdminPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly refunds: PaymentRefundsService,
  ) {}

  /** Payments named by recent admin alerts (`admin:{kind}:{paymentId}:{adminId}`). */
  private async alertedPaymentIds(): Promise<string[]> {
    const rows = await this.prisma.notification.findMany({
      where: {
        dedupeKey: { startsWith: ADMIN_ALERT_KEY_PREFIX },
        createdAt: { gte: new Date(Date.now() - ALERT_LOOKBACK_MS) },
      },
      select: { dedupeKey: true },
      take: 1000,
    });
    const ids = new Set<string>();
    for (const r of rows) {
      const id = r.dedupeKey ? paymentIdFromAlertKey(r.dedupeKey) : null;
      if (id) ids.add(id);
    }
    return [...ids];
  }

  async list(query: AdminPaymentsQuery): Promise<{ data: AdminPayment[]; meta: PaginationMeta }> {
    const tz = this.config.get('CLINIC_TIMEZONE');
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) createdAt.gte = clinicDayRangeUtc(query.from, tz).start;
    if (query.to) createdAt.lt = clinicDayRangeUtc(query.to, tz).end;

    const alerted = query.needsAttention ? await this.alertedPaymentIds() : [];
    const where: Prisma.PaymentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.provider ? { provider: query.provider } : {}),
      ...(query.from || query.to ? { createdAt } : {}),
      ...(query.needsAttention
        ? {
            OR: [
              // Refund still not confirmed by the gateway.
              {
                status: PaymentStatus.REFUND_PENDING,
                updatedAt: { lt: new Date(Date.now() - STUCK_REFUND_MS) },
              },
              // A failed refund an admin was alerted about (no need to wait for STUCK_REFUND_MS).
              ...(alerted.length
                ? [{ status: PaymentStatus.REFUND_PENDING, id: { in: alerted } }]
                : []),
              // Refunded at the gateway outside MediBook: our own refunds always set a reason.
              { status: PaymentStatus.REFUNDED, failureReason: null },
              // Money kept for an appointment that will not take place (unless kept by policy).
              {
                status: PaymentStatus.SUCCEEDED,
                // Plain NOT would also drop NULL reasons (SQL three-valued logic).
                OR: [{ failureReason: null }, { failureReason: { not: LATE_CANCEL_NO_REFUND } }],
                appointment: {
                  status: { in: [AppointmentStatus.CANCELLED, AppointmentStatus.EXPIRED] },
                },
              },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.payment.findMany({
        where,
        select: paymentSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.payment.count({ where }),
    ]);
    return {
      data: rows.map(toAdminPayment),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  /** Manual refund (SYSTEM_DESIGN 8.6): goes through the same job as automatic refunds. */
  async refund(actor: Actor, paymentId: string, input: AdminRefundInput): Promise<AdminPayment> {
    const p = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: paymentSelect,
    });
    if (!p) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    const amount = p.amount - p.refundedAmount;
    if (p.status !== PaymentStatus.SUCCEEDED || amount <= 0) {
      throw new AppException(ErrorCode.PAYMENT_NOT_REFUNDABLE, HttpStatus.CONFLICT);
    }
    const outcome = await this.refunds.requestRefund(paymentId, amount, `ADMIN: ${input.reason}`);
    if (outcome === 'NOT_REFUNDABLE') {
      throw new AppException(ErrorCode.PAYMENT_NOT_REFUNDABLE, HttpStatus.CONFLICT);
    }
    if (outcome === 'REQUESTED') {
      await this.audit.record({
        actorId: actor.id,
        action: 'payment.refund',
        entity: 'Payment',
        entityId: paymentId,
        metadata: { amount, reason: input.reason },
        ip: actor.ip,
      });
    }
    const after = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: paymentSelect,
    });
    return toAdminPayment(after);
  }
}
