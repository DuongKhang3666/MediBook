import { Injectable, Logger } from '@nestjs/common';
import { NotificationType, Role } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationsService } from './notifications.service';

/** Payment incidents that automation cannot resolve; each one needs an admin. */
export const AdminAlertKind = {
  /** `process-refund` gave up (retries exhausted or non-retryable error). */
  REFUND_FAILED: 'refund-failed',
  /** The gateway reported that our refund request failed. */
  GATEWAY_REFUND_FAILED: 'gateway-refund-failed',
  /** The payment was refunded at the gateway outside MediBook (e.g. Stripe dashboard). */
  EXTERNAL_REFUND: 'external-refund',
} as const;
export type AdminAlertKind = (typeof AdminAlertKind)[keyof typeof AdminAlertKind];

const TITLE: Record<AdminAlertKind, string> = {
  'refund-failed': 'Hoàn tiền tự động thất bại',
  'gateway-refund-failed': 'Cổng thanh toán báo hoàn tiền thất bại',
  'external-refund': 'Giao dịch được hoàn tiền ngoài hệ thống',
};

/** Prefix of every admin alert's dedupeKey: `admin:{kind}:{paymentId}:{adminId}`. */
export const ADMIN_ALERT_KEY_PREFIX = 'admin:';

/** Parses the payment id out of an admin alert's stored dedupeKey. */
export function paymentIdFromAlertKey(dedupeKey: string): string | null {
  const parts = dedupeKey.split(':');
  return parts.length === 4 && parts[0] === 'admin' ? (parts[2] ?? null) : null;
}

/**
 * Replaces the `[ADMIN ACTION REQUIRED]` log lines with an in-app notification (and a
 * `notification:new` push) to every active admin. Call after commit. Never throws: the log line
 * stays as the fallback. One alert per (kind, payment, admin), so retries do not repeat it.
 */
@Injectable()
export class AdminAlertsService {
  private readonly logger = new Logger(AdminAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async notifyAdmins(kind: AdminAlertKind, paymentId: string, message: string): Promise<void> {
    this.logger.error(`[ADMIN ACTION REQUIRED] ${message}`);
    try {
      const admins = await this.prisma.user.findMany({
        where: { role: Role.ADMIN, isActive: true },
        select: { id: true },
      });
      const payment = await this.prisma.payment.findUnique({
        where: { id: paymentId },
        select: { appointmentId: true },
      });
      for (const admin of admins) {
        await this.notifications.create(admin.id, {
          dedupeKey: `${ADMIN_ALERT_KEY_PREFIX}${kind}:${paymentId}`,
          type: NotificationType.SYSTEM,
          title: TITLE[kind],
          body: message,
          data: { paymentId, ...(payment ? { appointmentId: payment.appointmentId } : {}) },
        });
      }
    } catch (err) {
      this.logger.warn(`Admin alert ${kind} for ${paymentId} failed: ${(err as Error).message}`);
    }
  }
}
