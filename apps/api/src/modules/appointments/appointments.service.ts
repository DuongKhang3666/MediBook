import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type Appointment,
  type AppointmentDetail,
  ErrorCode,
  type MyAppointmentsQuery,
  type PaginationMeta,
  Role,
} from '@medibook/shared';
import { type Prisma } from '@prisma/client';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Clock } from '../slots/clock';
import {
  type AppointmentViewContext,
  appointmentPaymentSelect,
  appointmentSelect,
  pickAppointmentPayment,
  toAppointment,
} from './appointment.mapper';

/** Read side of appointments. Ownership is checked here, not in guards (SYSTEM_DESIGN 10.4). */
@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly config: AppConfigService,
  ) {}

  /** Upcoming: startAt >= now, soonest first. Past (and unscoped): latest first. */
  async listMine(
    user: AuthPrincipal,
    query: MyAppointmentsQuery,
  ): Promise<{ data: Appointment[]; meta: PaginationMeta }> {
    const { page, pageSize } = query;
    const now = this.clock.now();
    const where: Prisma.AppointmentWhereInput = {
      patient: { userId: user.id },
      ...(query.status ? { status: query.status } : {}),
      ...(query.scope === 'upcoming' ? { slot: { startAt: { gte: now } } } : {}),
      ...(query.scope === 'past' ? { slot: { startAt: { lt: now } } } : {}),
    };
    const direction = query.scope === 'upcoming' ? 'asc' : 'desc';
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        select: appointmentSelect,
        orderBy: [{ slot: { startAt: direction } }, { createdAt: direction }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.appointment.count({ where }),
    ]);
    const view = this.viewContext(true, now);
    return { data: rows.map((r) => toAppointment(r, view)), meta: { page, pageSize, total } };
  }

  /** Owner patient, the appointment's doctor, or an admin; everyone else gets 404. */
  async getForUser(user: AuthPrincipal, id: string): Promise<AppointmentDetail> {
    const row = await this.prisma.appointment.findUnique({
      where: { id },
      select: {
        ...appointmentSelect,
        patient: { select: { userId: true } },
        doctor: { select: { ...appointmentSelect.doctor.select, userId: true } },
      },
    });
    const isPatient = !!row && row.patient.userId === user.id;
    const allowed =
      !!row && (user.role === Role.ADMIN || isPatient || row.doctor.userId === user.id);
    if (!row || !allowed) {
      throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Không tìm thấy lịch hẹn');
    }
    const payments = await this.prisma.payment.findMany({
      where: { appointmentId: id },
      select: appointmentPaymentSelect,
      orderBy: { createdAt: 'desc' },
    });
    return {
      ...toAppointment(row, this.viewContext(isPatient, this.clock.now())),
      payment: pickAppointmentPayment(payments),
    };
  }

  private viewContext(viewerIsPatient: boolean, now: Date): AppointmentViewContext {
    return {
      viewerIsPatient,
      now,
      fullRefundHours: this.config.get('CANCEL_FULL_REFUND_HOURS'),
    };
  }
}
