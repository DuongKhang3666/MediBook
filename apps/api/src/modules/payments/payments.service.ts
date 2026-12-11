import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  type CreatePaymentInput,
  type CreatePaymentResponse,
  ErrorCode,
  type Payment as PaymentDto,
  Role,
} from '@medibook/shared';
import {
  AppointmentStatus,
  type Payment,
  type PaymentProvider,
  PaymentStatus,
} from '@prisma/client';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { lockPaymentsOf } from '../booking/booking-locks';
import { Clock } from '../slots/clock';
import { newTxnRef } from './payment-ids';
import { type RawCallback } from './payment-provider.adapter';
import { PaymentProvidersRegistry } from './payment-providers.registry';
import { PAYMENT_TX_OPTIONS } from './payment-settlement.service';
import { toPaymentDto } from './payment.mapper';

/** Less than this left on the hold: paying cannot finish in time, refuse up front. */
const MIN_PAY_WINDOW_MS = 30_000;

const CONFIRMED_OR_LATER: ReadonlySet<string> = new Set([
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.CHECKED_IN,
  AppointmentStatus.COMPLETED,
  AppointmentStatus.NO_SHOW,
]);

/** HTTP-facing payment operations. None of them changes state from a gateway's say-so. */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly registry: PaymentProvidersRegistry,
  ) {}

  providers(): PaymentProvider[] {
    return this.registry.available();
  }

  /**
   * POST /payments. Each call creates a new Payment with a fresh txnRef (SYSTEM_DESIGN 8.5.5).
   * Earlier PENDING payments of the appointment are left alone: the patient may still complete
   * them at the gateway; if two succeed, settlement refunds the second (DUPLICATE_PAYMENT) and
   * reconciliation expires the unpaid ones.
   */
  async create(
    user: AuthPrincipal,
    input: CreatePaymentInput,
    clientIp: string,
  ): Promise<CreatePaymentResponse> {
    const appt = await this.prisma.appointment.findUnique({
      where: { id: input.appointmentId },
      select: { id: true, code: true, patient: { select: { userId: true } } },
    });
    if (!appt || appt.patient.userId !== user.id) throw notFound();
    const adapter = this.registry.get(input.provider);
    if (!adapter) {
      throw new AppException(
        ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Cổng thanh toán này hiện không khả dụng',
      );
    }

    const now = this.clock.now();
    const payment = await this.prisma.$transaction(async (tx) => {
      // Lock order Payment -> Appointment (booking-locks.ts). Serialises with release/expiry, so a
      // hold cannot end between this check and the insert without expiring the new payment too.
      await lockPaymentsOf(tx, [appt.id]);
      const rows = await tx.$queryRaw<
        { status: string; holdExpiresAt: Date | null; priceAtBooking: number }[]
      >`SELECT status::text AS status, "holdExpiresAt", "priceAtBooking" FROM "Appointment"
        WHERE id = ${appt.id} FOR UPDATE`;
      const a = rows[0];
      if (!a) throw notFound();
      const paid = await tx.payment.count({
        where: { appointmentId: appt.id, status: PaymentStatus.SUCCEEDED },
      });
      if (paid > 0 || CONFIRMED_OR_LATER.has(a.status)) {
        throw new AppException(
          ErrorCode.PAYMENT_ALREADY_SUCCEEDED,
          HttpStatus.CONFLICT,
          'Lịch hẹn này đã được thanh toán',
        );
      }
      if (
        a.status !== AppointmentStatus.PENDING_PAYMENT ||
        !a.holdExpiresAt ||
        a.holdExpiresAt.getTime() - now.getTime() < MIN_PAY_WINDOW_MS
      ) {
        throw new AppException(
          ErrorCode.APPOINTMENT_NOT_PAYABLE,
          HttpStatus.CONFLICT,
          'Giữ chỗ đã hết hạn hoặc lịch hẹn không còn chờ thanh toán',
        );
      }
      return tx.payment.create({
        data: {
          appointmentId: appt.id,
          provider: input.provider,
          status: PaymentStatus.PENDING,
          amount: a.priceAtBooking,
          currency: 'VND',
          txnRef: newTxnRef(now),
          expiresAt: a.holdExpiresAt,
          // Explicit: VNPay needs this exact instant again (vnp_CreateDate / vnp_TransactionDate).
          createdAt: now,
        },
      });
    }, PAYMENT_TX_OPTIONS);

    let started;
    try {
      started = await adapter.createPayment({
        payment,
        appointment: { id: appt.id, code: appt.code },
        clientIp,
        expiresAt: payment.expiresAt,
      });
    } catch (err) {
      this.logger.error(`Creating ${payment.provider} payment ${payment.id} failed`, err as Error);
      await this.prisma.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.PENDING },
        data: { status: PaymentStatus.FAILED, failureReason: 'CREATE_FAILED' },
      });
      throw new AppException(
        ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
        HttpStatus.SERVICE_UNAVAILABLE,
        'Không kết nối được cổng thanh toán, vui lòng thử lại',
      );
    }
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        payUrl: started.payUrl,
        ...(started.providerTxnId ? { providerTxnId: started.providerTxnId } : {}),
      },
    });
    return {
      paymentId: payment.id,
      provider: payment.provider,
      payUrl: started.payUrl,
      clientSecret: started.clientSecret,
      expiresAt: payment.expiresAt.toISOString(),
    };
  }

  /** GET /payments/:id: the appointment's patient or an admin; anyone else gets 404. */
  async getForUser(user: AuthPrincipal, id: string): Promise<PaymentDto> {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: { appointment: { select: { patient: { select: { userId: true } } } } },
    });
    if (!payment) throw notFound();
    const owner = payment.appointment.patient.userId === user.id;
    if (!owner && user.role !== Role.ADMIN) throw notFound();
    return toPaymentDto(payment);
  }

  /**
   * Return URL (SYSTEM_DESIGN 8.2): verify the signature, then report the state stored in the DB.
   * Never changes state; the IPN does.
   */
  async verifyReturn(provider: PaymentProvider, raw: RawCallback): Promise<PaymentDto> {
    const adapter = this.registry.get(provider);
    if (!adapter) {
      throw new AppException(
        ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Cổng thanh toán này hiện không khả dụng',
      );
    }
    const verification = adapter.verifyCallback(raw);
    if (!verification.valid) {
      throw new AppException(
        ErrorCode.INVALID_SIGNATURE,
        HttpStatus.BAD_REQUEST,
        'Chữ ký không hợp lệ',
      );
    }
    const { txnRef } = verification.callback;
    const payment: Payment | null = txnRef
      ? await this.prisma.payment.findUnique({ where: { txnRef } })
      : null;
    if (!payment || payment.provider !== provider) throw notFound();
    return toPaymentDto(payment);
  }
}

function notFound(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Không tìm thấy');
}
