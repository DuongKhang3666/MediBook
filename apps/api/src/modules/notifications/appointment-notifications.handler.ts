import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { AppointmentStatus, NotificationType, PaymentStatus, type Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationJob, QueueName } from '../../infra/queue/queue.constants';
import { EmailQueueService } from './email-queue.service';
import { buildIcs } from './ics';
import {
  DomainEvent,
  type DomainEventJobData,
  REMINDER_OFFSET_MS,
  type ReminderJobData,
  type ReminderKind,
  reminderJobId,
} from './notification-events';
import { NotificationsService } from './notifications.service';

const appointmentInclude = {
  slot: { select: { startAt: true, endAt: true } },
  patient: { select: { user: { select: { id: true, email: true, fullName: true } } } },
  doctor: {
    select: {
      title: true,
      user: { select: { id: true, fullName: true } },
      specialty: { select: { name: true } },
    },
  },
} satisfies Prisma.AppointmentInclude;
type AppointmentView = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

const ACTIVE_CONFIRMED = new Set<AppointmentStatus>([
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.CHECKED_IN,
]);

/** Refund reasons that mean "we took the money but could not book you". */
const CONFLICT_REASON_TEXT: Record<string, string> = {
  SLOT_CONFLICT: 'khung giờ đã được người khác đặt trước khi thanh toán của bạn được xác nhận',
  SLOT_IN_PAST: 'kết quả thanh toán đến sau giờ khám',
  APPOINTMENT_OVERLAP: 'bạn đã có một lịch hẹn khác được xác nhận vào cùng giờ',
};

const PROVIDER_NAME: Record<string, string> = {
  VNPAY: 'VNPay',
  MOMO: 'Ví MoMo',
  STRIPE: 'thẻ quốc tế (Stripe)',
};

/**
 * Worker-side fan-out of domain events (SYSTEM_DESIGN 7, 9.1, 9.3): in-app notification, email
 * and reminder scheduling. Every handler re-reads the current state (9.2), so late, duplicated or
 * out-of-order jobs do nothing wrong. Emails are idempotent by `email:{template}:{entityId}`.
 */
@Injectable()
export class AppointmentNotificationsHandler {
  private readonly logger = new Logger(AppointmentNotificationsHandler.name);
  private readonly dateFormat: Intl.DateTimeFormat;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly notifications: NotificationsService,
    private readonly emails: EmailQueueService,
    @InjectQueue(QueueName.NOTIFICATION) private readonly queue: Queue,
  ) {
    this.dateFormat = new Intl.DateTimeFormat('vi-VN', {
      timeZone: config.get('CLINIC_TIMEZONE'),
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  async handle(data: DomainEventJobData, now: Date = new Date()): Promise<void> {
    switch (data.event) {
      case DomainEvent.APPOINTMENT_CONFIRMED:
        return this.onConfirmed(data.appointmentId, now);
      case DomainEvent.APPOINTMENT_CANCELLED:
        return this.onCancelled(data.appointmentId);
      case DomainEvent.REFUND_REQUESTED:
        return this.onRefundRequested(data.paymentId);
      case DomainEvent.PAYMENT_REFUNDED:
        return this.onRefunded(data.paymentId);
    }
  }

  async onConfirmed(appointmentId: string, now: Date = new Date()): Promise<void> {
    const a = await this.loadAppointment(appointmentId);
    if (!a || !ACTIVE_CONFIRMED.has(a.status)) {
      this.logger.log(`Skip confirmed notice for ${appointmentId}: ${a?.status ?? 'missing'}`);
      return;
    }
    const when = this.formatStart(a.slot.startAt);
    const doctorName = this.doctorName(a);

    await this.notifications.create(a.patient.user.id, {
      dedupeKey: `appt-confirmed:${a.id}`,
      type: NotificationType.APPOINTMENT_CONFIRMED,
      title: 'Lịch hẹn đã được xác nhận',
      body: `Lịch khám với ${doctorName} lúc ${when} (mã ${a.code}) đã được xác nhận.`,
      data: { appointmentId },
    });
    await this.notifications.create(a.doctor.user.id, {
      dedupeKey: `appt-confirmed:${a.id}`,
      type: NotificationType.APPOINTMENT_CONFIRMED,
      title: 'Có lịch hẹn mới',
      body: `Bạn có lịch khám mới lúc ${when} (mã ${a.code}).`,
      data: { appointmentId },
    });

    const ics = buildIcs({
      uid: `${a.id}@medibook`,
      start: a.slot.startAt,
      end: a.slot.endAt,
      summary: `Khám bệnh với ${doctorName}`,
      description: `Mã lịch hẹn: ${a.code}. Vui lòng đến trước giờ hẹn 15 phút.`,
      location: this.config.get('CLINIC_ADDRESS'),
    });
    await this.emails.enqueue(
      {
        template: 'appointment-confirmed',
        to: a.patient.user.email,
        props: {
          fullName: a.patient.user.fullName,
          appointmentCode: a.code,
          doctorName,
          specialtyName: a.doctor.specialty.name,
          startAtText: when,
          clinicAddress: this.config.get('CLINIC_ADDRESS'),
          amountText: formatVnd(a.priceAtBooking),
          appointmentUrl: this.appointmentUrl(a.id),
        },
        attachments: [
          {
            filename: `lich-hen-${a.code}.ics`,
            content: ics,
            contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
          },
        ],
      },
      a.id,
    );
    await this.scheduleReminders(a.id, a.slot.startAt, now);
  }

  async onCancelled(appointmentId: string): Promise<void> {
    await this.cancelReminders(appointmentId);
    const a = await this.loadAppointment(appointmentId);
    if (!a || a.status !== AppointmentStatus.CANCELLED) {
      this.logger.log(`Skip cancelled notice for ${appointmentId}: ${a?.status ?? 'missing'}`);
      return;
    }
    const when = this.formatStart(a.slot.startAt);
    const doctorName = this.doctorName(a);
    const refund = await this.prisma.payment.aggregate({
      where: {
        appointmentId,
        status: { in: [PaymentStatus.REFUND_PENDING, PaymentStatus.REFUNDED] },
      },
      _sum: { amount: true },
    });
    const refundAmount = refund._sum.amount ?? 0;
    const refundText =
      refundAmount > 0
        ? `Số tiền ${formatVnd(refundAmount)} sẽ được hoàn về phương thức thanh toán ban đầu trong vài ngày làm việc.`
        : null;

    await this.notifications.create(a.patient.user.id, {
      dedupeKey: `appt-cancelled:${a.id}`,
      type: NotificationType.APPOINTMENT_CANCELLED,
      title: 'Lịch hẹn đã bị huỷ',
      body: `Lịch khám với ${doctorName} lúc ${when} (mã ${a.code}) đã bị huỷ.${refundText ? ` ${refundText}` : ''}`,
      data: { appointmentId },
    });
    if (a.cancelledById !== a.doctor.user.id) {
      await this.notifications.create(a.doctor.user.id, {
        dedupeKey: `appt-cancelled:${a.id}`,
        type: NotificationType.APPOINTMENT_CANCELLED,
        title: 'Lịch hẹn đã bị huỷ',
        body: `Lịch khám lúc ${when} (mã ${a.code}) đã bị huỷ.`,
        data: { appointmentId },
      });
    }
    await this.emails.enqueue(
      {
        template: 'appointment-cancelled',
        to: a.patient.user.email,
        props: {
          fullName: a.patient.user.fullName,
          appointmentCode: a.code,
          doctorName,
          startAtText: when,
          reasonText: a.cancelReason,
          refundText,
          appointmentUrl: this.appointmentUrl(a.id),
        },
      },
      a.id,
    );
  }

  async onRefundRequested(paymentId: string): Promise<void> {
    const p = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: { status: true, amount: true, failureReason: true, appointmentId: true },
    });
    if (!p) return;
    const a = await this.loadAppointment(p.appointmentId);
    if (!a) return;
    const reason = p.failureReason ?? '';
    const userId = a.patient.user.id;

    if (reason === 'DUPLICATE_PAYMENT') {
      await this.notifications.create(userId, {
        dedupeKey: `refund-requested:${paymentId}`,
        type: NotificationType.PAYMENT_REFUNDED,
        title: 'Phát hiện thanh toán trùng',
        body: `Lịch hẹn ${a.code} đã được thanh toán trước đó. Khoản ${formatVnd(p.amount)} trả thêm sẽ được hoàn lại.`,
        data: { appointmentId: a.id, paymentId },
      });
      return;
    }
    const reasonText = CONFLICT_REASON_TEXT[reason];
    // Refunds caused by a cancellation are announced by the cancellation itself.
    if (!reasonText) return;

    const when = this.formatStart(a.slot.startAt);
    const doctorName = this.doctorName(a);
    await this.notifications.create(userId, {
      dedupeKey: `refund-requested:${paymentId}`,
      type: NotificationType.SYSTEM,
      title: 'Không thể xác nhận lịch hẹn',
      body: `Rất tiếc, lịch khám lúc ${when} không thể xác nhận vì ${reasonText}. Số tiền ${formatVnd(p.amount)} sẽ được hoàn lại.`,
      data: { appointmentId: a.id, paymentId },
    });
    await this.emails.enqueue(
      {
        template: 'booking-conflict',
        to: a.patient.user.email,
        props: {
          fullName: a.patient.user.fullName,
          doctorName,
          startAtText: when,
          amountText: formatVnd(p.amount),
          reasonText,
          doctorsUrl: new URL('/doctors', this.config.get('APP_URL')).toString(),
        },
      },
      paymentId,
    );
  }

  async onRefunded(paymentId: string): Promise<void> {
    const p = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        status: true,
        provider: true,
        refundedAmount: true,
        amount: true,
        appointment: {
          select: {
            id: true,
            code: true,
            patient: { select: { user: { select: { id: true, email: true, fullName: true } } } },
          },
        },
      },
    });
    if (!p || p.status !== PaymentStatus.REFUNDED) return;
    const amount = p.refundedAmount > 0 ? p.refundedAmount : p.amount;
    const user = p.appointment.patient.user;
    await this.notifications.create(user.id, {
      dedupeKey: `payment-refunded:${paymentId}`,
      type: NotificationType.PAYMENT_REFUNDED,
      title: 'Đã hoàn tiền',
      body: `Đã hoàn ${formatVnd(amount)} cho lịch hẹn ${p.appointment.code}.`,
      data: { appointmentId: p.appointment.id, paymentId },
    });
    await this.emails.enqueue(
      {
        template: 'payment-refunded',
        to: user.email,
        props: {
          fullName: user.fullName,
          appointmentCode: p.appointment.code,
          amountText: formatVnd(amount),
          providerName: PROVIDER_NAME[p.provider] ?? p.provider,
        },
      },
      paymentId,
    );
  }

  /** Reminder job: only for an appointment that is still confirmed and still ahead. */
  async remind(data: ReminderJobData, now: Date = new Date()): Promise<void> {
    const a = await this.loadAppointment(data.appointmentId);
    if (!a || a.status !== AppointmentStatus.CONFIRMED || a.slot.startAt <= now) return;
    // Stale reminder (worker was down): the 24h one is skipped once the 2h window has begun.
    const untilStart = a.slot.startAt.getTime() - now.getTime();
    if (data.kind === '24h' && untilStart <= REMINDER_OFFSET_MS['2h']) return;
    const when = this.formatStart(a.slot.startAt);
    const doctorName = this.doctorName(a);
    const hours = data.kind === '24h' ? 24 : 2;
    await this.notifications.create(a.patient.user.id, {
      dedupeKey: `reminder-${data.kind}:${a.id}`,
      type: NotificationType.APPOINTMENT_REMINDER,
      title: hours === 24 ? 'Nhắc lịch khám ngày mai' : 'Sắp đến giờ khám',
      body: `Bạn có lịch khám với ${doctorName} lúc ${when} (mã ${a.code}).`,
      data: { appointmentId: a.id },
    });
    await this.emails.enqueue(
      {
        template: 'appointment-reminder',
        to: a.patient.user.email,
        props: {
          fullName: a.patient.user.fullName,
          appointmentCode: a.code,
          doctorName,
          startAtText: when,
          hoursBefore: hours,
          clinicAddress: this.config.get('CLINIC_ADDRESS'),
          appointmentUrl: this.appointmentUrl(a.id),
        },
      },
      `${a.id}-${data.kind}`,
    );
  }

  /** Delayed jobs at startAt - 24h / - 2h; a moment already past is skipped (9.1). */
  async scheduleReminders(appointmentId: string, startAt: Date, now: Date): Promise<void> {
    for (const kind of Object.keys(REMINDER_OFFSET_MS) as ReminderKind[]) {
      const delay = startAt.getTime() - REMINDER_OFFSET_MS[kind] - now.getTime();
      if (delay <= 0) continue;
      const data: ReminderJobData = { appointmentId, kind };
      await this.queue.add(NotificationJob.REMINDER, data, {
        jobId: reminderJobId(kind, appointmentId),
        delay,
      });
    }
  }

  async cancelReminders(appointmentId: string): Promise<void> {
    for (const kind of Object.keys(REMINDER_OFFSET_MS) as ReminderKind[]) {
      // remove() is a no-op for a missing job; an active job finishes and re-checks the status.
      await this.queue.remove(reminderJobId(kind, appointmentId));
    }
  }

  private loadAppointment(id: string): Promise<AppointmentView | null> {
    return this.prisma.appointment.findUnique({ where: { id }, include: appointmentInclude });
  }

  private doctorName(a: AppointmentView): string {
    return `${a.doctor.title} ${a.doctor.user.fullName}`.trim();
  }

  private formatStart(d: Date): string {
    return this.dateFormat.format(d);
  }

  private appointmentUrl(id: string): string {
    return new URL(`/me/appointments/${id}`, this.config.get('APP_URL')).toString();
  }
}

export function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(amount)} ₫`;
}
