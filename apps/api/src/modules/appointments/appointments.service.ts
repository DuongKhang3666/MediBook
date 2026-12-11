import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type Appointment,
  ErrorCode,
  type MyAppointmentsQuery,
  type PaginationMeta,
  Role,
} from '@medibook/shared';
import { type Prisma } from '@prisma/client';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Clock } from '../slots/clock';
import { appointmentSelect, toAppointment } from './appointment.mapper';

/** Read side of appointments. Ownership is checked here, not in guards (SYSTEM_DESIGN 10.4). */
@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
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
    return { data: rows.map(toAppointment), meta: { page, pageSize, total } };
  }

  /** Owner patient, the appointment's doctor, or an admin; everyone else gets 404. */
  async getForUser(user: AuthPrincipal, id: string): Promise<Appointment> {
    const row = await this.prisma.appointment.findUnique({
      where: { id },
      select: {
        ...appointmentSelect,
        patient: { select: { userId: true } },
        doctor: { select: { ...appointmentSelect.doctor.select, userId: true } },
      },
    });
    const allowed =
      !!row &&
      (user.role === Role.ADMIN || row.patient.userId === user.id || row.doctor.userId === user.id);
    if (!row || !allowed) {
      throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Không tìm thấy lịch hẹn');
    }
    return toAppointment(row);
  }
}
