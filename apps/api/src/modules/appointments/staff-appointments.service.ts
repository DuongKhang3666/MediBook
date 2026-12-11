import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminAppointmentsQuery,
  type DoctorAppointmentsQuery,
  ErrorCode,
  type PaginationMeta,
  type StaffAppointment,
} from '@medibook/shared';
import { AppointmentStatus, Prisma } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BookingJobs } from '../booking/booking-jobs';
import { RealtimeEmitter } from '../realtime/realtime-emitter';
import { Clock } from '../slots/clock';
import { addDays, clinicDateOf, startOfClinicDay } from '../slots/slot-computation';
import { staffAppointmentSelect, toStaffAppointment } from './appointment.mapper';
import {
  CHECK_IN_CLOSES_AFTER_MS,
  CHECK_IN_OPENS_BEFORE_MS,
  isWithinCheckInWindow,
  noShowAllowed,
} from './cancellation-policy';

type Page<T> = { data: T[]; meta: PaginationMeta };

/** Doctor-driven transitions (SYSTEM_DESIGN 6.7). */
type DoctorAction = 'check-in' | 'complete' | 'no-show';

const ACTION_FROM: Record<DoctorAction, AppointmentStatus> = {
  'check-in': AppointmentStatus.CONFIRMED,
  complete: AppointmentStatus.CHECKED_IN,
  'no-show': AppointmentStatus.CONFIRMED,
};
const ACTION_TO: Record<DoctorAction, AppointmentStatus> = {
  'check-in': AppointmentStatus.CHECKED_IN,
  complete: AppointmentStatus.COMPLETED,
  'no-show': AppointmentStatus.NO_SHOW,
};

/**
 * Doctor's and admin's views of appointments (staffAppointmentSchema: with the patient) and the
 * doctor's visit transitions. Every transition is one conditional update scoped by the doctor,
 * the expected status and the time window, so it races safely with the automatic no-show job
 * and with cancellations (whichever commits first wins, the other matches nothing).
 */
@Injectable()
export class StaffAppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly config: AppConfigService,
    private readonly jobs: BookingJobs,
    private readonly emitter: RealtimeEmitter,
  ) {}

  // ---- Doctor ----

  /**
   * One clinic day (default: today) of the signed-in doctor, by start time. Only appointments
   * that were ever confirmed: unpaid or expired holds are not the doctor's business.
   */
  async listForDoctor(
    userId: string,
    query: DoctorAppointmentsQuery,
  ): Promise<Page<StaffAppointment>> {
    const doctorId = await this.doctorIdOf(userId);
    const timeZone = this.config.get('CLINIC_TIMEZONE');
    const date = query.date ?? clinicDateOf(this.clock.now(), timeZone);
    const where: Prisma.AppointmentWhereInput = {
      doctorId,
      confirmedAt: { not: null },
      ...(query.status ? { status: query.status } : {}),
      slot: {
        startAt: {
          gte: startOfClinicDay(date, timeZone),
          lt: startOfClinicDay(addDays(date, 1), timeZone),
        },
      },
    };
    return this.page(where, [{ slot: { startAt: 'asc' } }, { createdAt: 'asc' }], query);
  }

  /**
   * CONFIRMED -> CHECKED_IN, from CHECK_IN_OPENS_BEFORE_MS before the slot until the no-show
   * deadline (slot end + CHECK_IN_CLOSES_AFTER_MS).
   */
  checkIn(userId: string, appointmentId: string): Promise<StaffAppointment> {
    const now = this.clock.now();
    return this.transition(userId, appointmentId, 'check-in', {
      where: {
        slot: {
          startAt: { lte: new Date(now.getTime() + CHECK_IN_OPENS_BEFORE_MS) },
          endAt: { gte: new Date(now.getTime() - CHECK_IN_CLOSES_AFTER_MS) },
        },
      },
      data: { status: AppointmentStatus.CHECKED_IN, checkedInAt: now },
    });
  }

  /** CHECKED_IN -> COMPLETED with the doctor's notes. */
  complete(userId: string, appointmentId: string, notes?: string): Promise<StaffAppointment> {
    const now = this.clock.now();
    return this.transition(userId, appointmentId, 'complete', {
      where: {},
      data: {
        status: AppointmentStatus.COMPLETED,
        completedAt: now,
        ...(notes ? { doctorNotes: notes } : {}),
      },
    });
  }

  /** CONFIRMED -> NO_SHOW once the visit should have started (the job does it automatically later). */
  noShow(userId: string, appointmentId: string): Promise<StaffAppointment> {
    const now = this.clock.now();
    return this.transition(userId, appointmentId, 'no-show', {
      where: { slot: { startAt: { lte: now } } },
      data: { status: AppointmentStatus.NO_SHOW },
    });
  }

  // ---- Admin ----

  /** Newest first. `q`: booking code, patient name or email (case-insensitive). */
  async listForAdmin(query: AdminAppointmentsQuery): Promise<Page<StaffAppointment>> {
    const timeZone = this.config.get('CLINIC_TIMEZONE');
    const startAt: Prisma.DateTimeFilter = {
      ...(query.from ? { gte: startOfClinicDay(query.from, timeZone) } : {}),
      ...(query.to ? { lt: startOfClinicDay(addDays(query.to, 1), timeZone) } : {}),
    };
    const q = query.q;
    const where: Prisma.AppointmentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.doctorId ? { doctorId: query.doctorId } : {}),
      ...(query.from || query.to ? { slot: { startAt } } : {}),
      ...(q
        ? {
            OR: [
              { code: { contains: q, mode: 'insensitive' } },
              { patient: { user: { fullName: { contains: q, mode: 'insensitive' } } } },
              { patient: { user: { email: { contains: q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    return this.page(where, [{ createdAt: 'desc' }, { id: 'desc' }], query);
  }

  async getStaffView(appointmentId: string): Promise<StaffAppointment> {
    const row = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: staffAppointmentSelect,
    });
    if (!row) throw notFound();
    return toStaffAppointment(row);
  }

  // ---- internals ----

  private async page(
    where: Prisma.AppointmentWhereInput,
    orderBy: Prisma.AppointmentOrderByWithRelationInput[],
    { page, pageSize }: { page: number; pageSize: number },
  ): Promise<Page<StaffAppointment>> {
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.appointment.findMany({
        where,
        select: staffAppointmentSelect,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.appointment.count({ where }),
    ]);
    return { data: rows.map(toStaffAppointment), meta: { page, pageSize, total } };
  }

  private async transition(
    userId: string,
    appointmentId: string,
    action: DoctorAction,
    change: {
      where: Prisma.AppointmentWhereInput;
      data: Prisma.AppointmentUpdateManyMutationInput;
    },
  ): Promise<StaffAppointment> {
    const doctorId = await this.doctorIdOf(userId);
    const { count } = await this.prisma.appointment.updateMany({
      where: { ...change.where, id: appointmentId, doctorId, status: ACTION_FROM[action] },
      data: change.data,
    });
    if (count !== 1) throw await this.rejection(appointmentId, doctorId, action);

    const row = await this.prisma.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
      select: {
        ...staffAppointmentSelect,
        patient: { select: { ...staffAppointmentSelect.patient.select, userId: true } },
      },
    });
    // After the update committed (single statement). The no-show job has nothing left to do
    // once the appointment left CONFIRMED; removing it is best effort and never throws.
    await this.jobs.cancelMarkNoShow(appointmentId);
    this.emitter.appointmentUpdated(row.patient.userId, {
      appointmentId,
      status: ACTION_TO[action],
    });
    return toStaffAppointment(row);
  }

  /** Why a doctor transition matched nothing: 404 (not the doctor's) or 409 with the reason. */
  private async rejection(
    appointmentId: string,
    doctorId: string,
    action: DoctorAction,
  ): Promise<AppException> {
    const row = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, doctorId },
      select: { status: true, slot: { select: { startAt: true, endAt: true } } },
    });
    if (!row) return notFound();
    const now = this.clock.now();
    let message = `Không thể chuyển lịch hẹn từ trạng thái ${row.status}`;
    if (row.status === ACTION_FROM[action]) {
      if (action === 'check-in' && !isWithinCheckInWindow(row.slot, now)) {
        message =
          now < row.slot.startAt
            ? 'Chưa đến giờ check-in (mở trước giờ khám 60 phút)'
            : 'Đã quá thời gian check-in của lịch hẹn';
      } else if (action === 'no-show' && !noShowAllowed(row.slot, now)) {
        message = 'Chưa đến giờ khám, chưa thể đánh dấu vắng mặt';
      }
    }
    return new AppException(ErrorCode.APPOINTMENT_INVALID_TRANSITION, HttpStatus.CONFLICT, message);
  }

  private async doctorIdOf(userId: string): Promise<string> {
    const doctor = await this.prisma.doctorProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!doctor) throw notFound();
    return doctor.id;
  }
}

function notFound(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Không tìm thấy lịch hẹn');
}
