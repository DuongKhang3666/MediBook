import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  type DoctorDetail,
  type DoctorProfileUpdateInput,
  ErrorCode,
  type ScheduleException,
  type ScheduleExceptionCreateInput,
  type WeeklyScheduleInput,
  type WeeklyShift,
} from '@medibook/shared';
import { AppException } from '../../common/exceptions/app.exception';
import { addDays, toClinicDate } from '../../common/time/clinic-time';
import { AppConfigService } from '../../config/app-config.service';
import { BookingJobsProducer } from '../../infra/queue/booking-jobs.producer';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { doctorDetailSelect, toDoctorDetail } from '../doctors/doctor.mapper';
import { DoctorsService } from '../doctors/doctors.service';
import { assertNoScheduleConflicts, SCHEDULE_CHANGE_TX_OPTIONS } from './schedule-conflicts';

/** Exceptions can be planned a little beyond the booking horizon. */
const EXCEPTION_MAX_DAYS_AHEAD = 365;

/**
 * The signed-in doctor's own schedule and profile. Every change that affects slots enqueues
 * `regenerate-doctor-slots` after the write committed (side-effect after commit).
 */
@Injectable()
export class SchedulesService {
  private readonly logger = new Logger(SchedulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly bookingJobs: BookingJobsProducer,
    private readonly doctors: DoctorsService,
  ) {}

  async getWeekly(userId: string): Promise<WeeklyShift[]> {
    const doctorId = await this.doctorIdOf(userId);
    return this.prisma.weeklySchedule.findMany({
      where: { doctorId, isActive: true },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      select: { dayOfWeek: true, startTime: true, endTime: true },
    });
  }

  async replaceWeekly(userId: string, input: WeeklyScheduleInput): Promise<WeeklyShift[]> {
    const doctorId = await this.doctorIdOf(userId);
    await this.prisma.$transaction(async (tx) => {
      // 409 if a paid visit would fall outside the new template (NEXT_STEPS P2-1).
      await assertNoScheduleConflicts(tx, doctorId, { shifts: input.shifts }, this.conflictOpts());
      await tx.weeklySchedule.deleteMany({ where: { doctorId } });
      await tx.weeklySchedule.createMany({
        data: input.shifts.map((s) => ({ doctorId, ...s })),
      });
    }, SCHEDULE_CHANGE_TX_OPTIONS);
    await this.afterSlotInputsChanged(doctorId);
    return this.getWeekly(userId);
  }

  async listExceptions(userId: string): Promise<ScheduleException[]> {
    const doctorId = await this.doctorIdOf(userId);
    const today = this.today();
    const rows = await this.prisma.scheduleException.findMany({
      where: { doctorId, date: { gte: dateOnly(today) } },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    });
    return rows.map(toException);
  }

  async addException(
    userId: string,
    input: ScheduleExceptionCreateInput,
  ): Promise<ScheduleException> {
    const doctorId = await this.doctorIdOf(userId);
    const today = this.today();
    if (input.date < today || input.date > addDays(today, EXCEPTION_MAX_DAYS_AHEAD)) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Exception date must be between today and one year ahead',
      );
    }
    const row = await this.prisma.scheduleException.create({
      data: {
        doctorId,
        date: dateOnly(input.date),
        startTime: input.startTime ?? null,
        endTime: input.endTime ?? null,
        reason: input.reason || null,
      },
    });
    await this.afterSlotInputsChanged(doctorId);
    return toException(row);
  }

  async removeException(userId: string, id: string): Promise<void> {
    const doctorId = await this.doctorIdOf(userId);
    // Scoped by doctorId: another doctor's id simply matches nothing (404, no leak).
    const { count } = await this.prisma.scheduleException.deleteMany({ where: { id, doctorId } });
    if (count === 0) {
      throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Exception not found');
    }
    await this.afterSlotInputsChanged(doctorId);
  }

  async getProfile(userId: string): Promise<DoctorDetail> {
    const row = await this.prisma.doctorProfile.findUnique({
      where: { userId },
      select: doctorDetailSelect,
    });
    if (!row) throw notADoctor();
    return toDoctorDetail(row);
  }

  async updateProfile(userId: string, input: DoctorProfileUpdateInput): Promise<DoctorDetail> {
    const before = await this.prisma.doctorProfile.findUnique({
      where: { userId },
      select: { id: true, slotDurationMin: true, isAcceptingBookings: true },
    });
    if (!before) throw notADoctor();
    const row = await this.prisma.$transaction(async (tx) => {
      if (input.slotDurationMin !== undefined) {
        await assertNoScheduleConflicts(
          tx,
          before.id,
          { slotDurationMin: input.slotDurationMin },
          this.conflictOpts(),
        );
      }
      return tx.doctorProfile.update({
        where: { userId },
        data: input,
        select: doctorDetailSelect,
      });
    }, SCHEDULE_CHANGE_TX_OPTIONS);
    const slotsAffected =
      (input.slotDurationMin !== undefined && input.slotDurationMin !== before.slotDurationMin) ||
      (input.isAcceptingBookings !== undefined &&
        input.isAcceptingBookings !== before.isAcceptingBookings);
    if (slotsAffected) await this.afterSlotInputsChanged(before.id);
    else await this.invalidateListQuietly();
    return toDoctorDetail(row);
  }

  /**
   * After commit. An enqueue failure must not turn a saved change into a 500: it is logged, and
   * the daily `generate-slots` run reconciles every doctor anyway.
   */
  private async afterSlotInputsChanged(doctorId: string): Promise<void> {
    try {
      await this.bookingJobs.regenerateDoctorSlots(doctorId);
    } catch (err) {
      this.logger.error(`Could not enqueue slot regeneration for doctor ${doctorId}`, err as Error);
    }
    await this.invalidateListQuietly();
  }

  private async invalidateListQuietly(): Promise<void> {
    try {
      await this.doctors.invalidateList();
    } catch (err) {
      this.logger.warn(`Doctor list cache invalidation failed: ${String(err)}`);
    }
  }

  private async doctorIdOf(userId: string): Promise<string> {
    const doctor = await this.prisma.doctorProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!doctor) throw notADoctor();
    return doctor.id;
  }

  private conflictOpts(): { now: Date; timeZone: string } {
    return { now: new Date(), timeZone: this.config.get('CLINIC_TIMEZONE') };
  }

  private today(): string {
    return toClinicDate(new Date(), this.config.get('CLINIC_TIMEZONE'));
  }
}

/** `@db.Date` columns hold a calendar date; Prisma maps them to UTC midnight. */
function dateOnly(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function toException(row: {
  id: string;
  date: Date;
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
}): ScheduleException {
  return {
    id: row.id,
    date: row.date.toISOString().slice(0, 10),
    startTime: row.startTime,
    endTime: row.endTime,
    reason: row.reason,
  };
}

function notADoctor(): AppException {
  // Role DOCTOR without a profile is a data problem, not the caller's fault; still a clean 404.
  return new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Doctor profile not found');
}
