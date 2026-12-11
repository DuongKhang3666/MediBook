import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { type DemoSimulateInput, type DemoSimulateResponse, ErrorCode } from '@medibook/shared';
import { PaymentProvider, PaymentStatus } from '@prisma/client';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Clock } from '../slots/clock';
import { PaymentProvidersRegistry } from './payment-providers.registry';
import { PaymentWebhooksService } from './payment-webhooks.service';
import { DemoGateway } from './providers/demo/demo-gateway';
import { signCallback, verifyPayLink } from './providers/demo/demo-signing';
import { DEMO_CONFIG, type DemoConfig } from './providers/demo/demo.config';

const PAID: ReadonlySet<PaymentStatus> = new Set([
  PaymentStatus.SUCCEEDED,
  PaymentStatus.REFUND_PENDING,
  PaymentStatus.REFUNDED,
]);

/**
 * POST /payments/demo/simulate: the user's click on the simulated gateway page.
 * 1. Only the patient who owns the payment's appointment (others: 404), and only with the
 *    signature the server put in the pay link (400 otherwise).
 * 2. The gateway state changes once (Lua in DemoGateway): concurrent or repeated clicks resolve to
 *    one outcome; repeating the same outcome re-sends the same callback.
 * 3. The gateway's signed callback goes through PaymentWebhooksService, the same path as every
 *    IPN: signature, amount, WebhookEvent idempotency, Payment FOR UPDATE, settlement. This
 *    service never writes Payment or Appointment.
 * Delivered synchronously (no artificial delay): the result page then shows the final state on
 * its first request, and a failed delivery is reported to the user, who can click again.
 */
@Injectable()
export class DemoSimulationService {
  private readonly logger = new Logger(DemoSimulationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly registry: PaymentProvidersRegistry,
    private readonly gateway: DemoGateway,
    private readonly webhooks: PaymentWebhooksService,
    @Inject(DEMO_CONFIG) private readonly config: DemoConfig | null,
  ) {}

  async simulate(
    user: AuthPrincipal,
    input: DemoSimulateInput,
    clientIp: string | undefined,
  ): Promise<DemoSimulateResponse> {
    const config = this.config;
    if (!config || !this.registry.get(PaymentProvider.DEMO)) throw notFound();

    const payment = await this.prisma.payment.findUnique({
      where: { txnRef: input.txnRef },
      select: {
        id: true,
        provider: true,
        status: true,
        amount: true,
        txnRef: true,
        expiresAt: true,
        appointment: { select: { patient: { select: { userId: true } } } },
      },
    });
    if (
      !payment ||
      payment.provider !== PaymentProvider.DEMO ||
      payment.appointment.patient.userId !== user.id
    ) {
      throw notFound();
    }
    if (!verifyPayLink(config.secret, payment, input.sig)) {
      throw new AppException(
        ErrorCode.INVALID_SIGNATURE,
        HttpStatus.BAD_REQUEST,
        'Chữ ký không hợp lệ',
      );
    }

    const transition = await this.gateway
      .transition(
        payment.txnRef,
        input.outcome,
        payment.status === PaymentStatus.PENDING,
        this.clock.now(),
      )
      .catch((err: Error) => {
        this.logger.error(`DEMO gateway state for ${payment.txnRef} unavailable`, err);
        throw unavailable();
      });
    if (transition !== 'OK' && transition !== 'SAME') {
      this.logger.warn(`DEMO simulate ${payment.txnRef} ${input.outcome} refused: ${transition}`);
      if (PAID.has(payment.status)) {
        throw new AppException(
          ErrorCode.PAYMENT_ALREADY_SUCCEEDED,
          HttpStatus.CONFLICT,
          'Giao dịch này đã được thanh toán',
        );
      }
      throw new AppException(
        ErrorCode.APPOINTMENT_NOT_PAYABLE,
        HttpStatus.CONFLICT,
        'Giao dịch đã kết thúc hoặc đã hết hạn',
      );
    }

    const txn = await this.gateway.get(payment.txnRef).catch((err: unknown) => {
      this.logger.error(`DEMO gateway read failed for ${payment.txnRef}`, err);
      return null;
    });
    if (!txn) throw unavailable();
    const body = signCallback(config.secret, {
      txnRef: payment.txnRef,
      amount: String(txn.amount),
      outcome: input.outcome,
      transId: txn.transId,
      paidAt: input.outcome === 'SUCCESS' && txn.paidAt ? String(txn.paidAt.getTime()) : '',
    });
    const ack = await this.webhooks.handleCallback(PaymentProvider.DEMO, { body, clientIp });
    switch (ack) {
      case 'OK':
      case 'ALREADY_PROCESSED':
        return { returnUrl: `/booking/result?provider=DEMO&paymentId=${payment.id}` };
      case 'RATE_LIMITED':
        throw new AppException(
          ErrorCode.TOO_MANY_REQUESTS,
          HttpStatus.TOO_MANY_REQUESTS,
          'Quá nhiều yêu cầu, vui lòng thử lại sau',
        );
      default:
        // The gateway state is kept: clicking the same button again re-sends the callback,
        // and reconcile-payments settles it from queryTransaction otherwise.
        this.logger.error(`DEMO callback for ${payment.txnRef} was not accepted: ${ack}`);
        throw unavailable();
    }
  }
}

function notFound(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Không tìm thấy');
}

function unavailable(): AppException {
  return new AppException(
    ErrorCode.PAYMENT_PROVIDER_UNAVAILABLE,
    HttpStatus.SERVICE_UNAVAILABLE,
    'Cổng mô phỏng chưa xử lý được yêu cầu, vui lòng thử lại',
  );
}
