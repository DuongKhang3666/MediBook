import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  type AdminDoctor,
  type AdminDoctorCreateInput,
  type AdminDoctorListQuery,
  type AdminDoctorUpdateInput,
  type AdminSpecialty,
  ErrorCode,
  type PaginationMeta,
  type SpecialtyInput,
  type SpecialtyUpdateInput,
} from '@medibook/shared';
import { Prisma, Role } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { BookingJobsProducer } from '../../infra/queue/booking-jobs.producer';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AccountEmailsService } from '../auth/account-emails.service';
import { DoctorsService } from '../doctors/doctors.service';
import {
  assertNoScheduleConflicts,
  SCHEDULE_CHANGE_TX_OPTIONS,
} from '../schedules/schedule-conflicts';
import { SpecialtiesService } from '../specialties/specialties.service';
import { AdminUsersService } from './admin-users.service';

const doctorSelect = {
  id: true,
  userId: true,
  title: true,
  yearsOfExperience: true,
  consultationFee: true,
  slotDurationMin: true,
  isAcceptingBookings: true,
  ratingAvg: true,
  ratingCount: true,
  createdAt: true,
  specialty: { select: { id: true, name: true } },
  user: {
    select: { email: true, fullName: true, phone: true, isActive: true, passwordHash: true },
  },
} satisfies Prisma.DoctorProfileSelect;
type DoctorRow = Prisma.DoctorProfileGetPayload<{ select: typeof doctorSelect }>;

const toAdminDoctor = (d: DoctorRow): AdminDoctor => ({
  id: d.id,
  userId: d.userId,
  email: d.user.email,
  fullName: d.user.fullName,
  phone: d.user.phone,
  title: d.title,
  specialty: d.specialty,
  yearsOfExperience: d.yearsOfExperience,
  consultationFee: d.consultationFee,
  slotDurationMin: d.slotDurationMin,
  isAcceptingBookings: d.isAcceptingBookings,
  isActive: d.user.isActive,
  hasPassword: d.user.passwordHash !== null,
  ratingAvg: d.ratingAvg,
  ratingCount: d.ratingCount,
  createdAt: d.createdAt.toISOString(),
});

const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

export interface Actor {
  id: string;
  ip?: string | null;
}

/** Admin CRUD for specialties and doctors (SYSTEM_DESIGN 2.3, 12.2). */
@Injectable()
export class AdminCatalogService {
  private readonly logger = new Logger(AdminCatalogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly specialties: SpecialtiesService,
    private readonly doctors: DoctorsService,
    private readonly accountEmails: AccountEmailsService,
    private readonly bookingJobs: BookingJobsProducer,
    private readonly users: AdminUsersService,
    private readonly config: AppConfigService,
  ) {}

  // ---------- specialties ----------

  async listSpecialties(): Promise<AdminSpecialty[]> {
    const rows = await this.prisma.specialty.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { doctors: true } } },
    });
    return rows.map((s) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      description: s.description,
      iconUrl: s.iconUrl,
      isActive: s.isActive,
      doctorCount: s._count.doctors,
    }));
  }

  async createSpecialty(actor: Actor, input: SpecialtyInput): Promise<AdminSpecialty> {
    try {
      const s = await this.prisma.specialty.create({
        data: {
          name: input.name,
          slug: input.slug,
          description: input.description ?? null,
          iconUrl: input.iconUrl ?? null,
          isActive: input.isActive ?? true,
        },
      });
      await this.afterSpecialtyChange(actor, 'specialty.create', s.id);
      return { ...s, doctorCount: 0 };
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppException(ErrorCode.CONFLICT, HttpStatus.CONFLICT);
      throw err;
    }
  }

  async updateSpecialty(
    actor: Actor,
    id: string,
    input: SpecialtyUpdateInput,
  ): Promise<AdminSpecialty> {
    try {
      const s = await this.prisma.specialty.update({
        where: { id },
        data: input,
        include: { _count: { select: { doctors: true } } },
      });
      await this.afterSpecialtyChange(actor, 'specialty.update', id, { ...input });
      const { _count, ...rest } = s;
      return { ...rest, doctorCount: _count.doctors };
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppException(ErrorCode.CONFLICT, HttpStatus.CONFLICT);
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
        throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
      }
      throw err;
    }
  }

  /** Only an unused specialty can be deleted; otherwise hide it (`isActive: false`). */
  async deleteSpecialty(actor: Actor, id: string): Promise<void> {
    const s = await this.prisma.specialty.findUnique({
      where: { id },
      include: { _count: { select: { doctors: true } } },
    });
    if (!s) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (s._count.doctors > 0) {
      throw new AppException(ErrorCode.SPECIALTY_IN_USE, HttpStatus.CONFLICT);
    }
    try {
      await this.prisma.specialty.delete({ where: { id } });
    } catch (err) {
      // A doctor was assigned concurrently (FK violation).
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        throw new AppException(ErrorCode.SPECIALTY_IN_USE, HttpStatus.CONFLICT);
      }
      throw err;
    }
    await this.afterSpecialtyChange(actor, 'specialty.delete', id, { name: s.name });
  }

  private async afterSpecialtyChange(
    actor: Actor,
    action: string,
    id: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record({
      actorId: actor.id,
      action,
      entity: 'Specialty',
      entityId: id,
      metadata,
      ip: actor.ip,
    });
    await Promise.all([this.specialties.invalidate(), this.doctors.invalidateList()]).catch(
      (err: unknown) => this.logger.warn(`Catalog cache not invalidated: ${String(err)}`),
    );
  }

  // ---------- doctors ----------

  async listDoctors(
    query: AdminDoctorListQuery,
  ): Promise<{ data: AdminDoctor[]; meta: PaginationMeta }> {
    const where: Prisma.DoctorProfileWhereInput = {
      ...(query.specialtyId ? { specialtyId: query.specialtyId } : {}),
      user: {
        ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
        ...(query.q
          ? {
              OR: [
                { fullName: { contains: query.q, mode: 'insensitive' } },
                { email: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.doctorProfile.findMany({
        where,
        select: doctorSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.doctorProfile.count({ where }),
    ]);
    return {
      data: rows.map(toAdminDoctor),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  async getDoctor(id: string): Promise<AdminDoctor> {
    const d = await this.prisma.doctorProfile.findUnique({ where: { id }, select: doctorSelect });
    if (!d) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    return toAdminDoctor(d);
  }

  /** Doctors never self-register (10.4): the account has no password until the invite is accepted. */
  async createDoctor(actor: Actor, input: AdminDoctorCreateInput): Promise<AdminDoctor> {
    const specialty = await this.prisma.specialty.findUnique({
      where: { id: input.specialtyId },
      select: { id: true },
    });
    if (!specialty) throw new AppException(ErrorCode.VALIDATION_FAILED, HttpStatus.BAD_REQUEST);

    let doctor: DoctorRow;
    try {
      doctor = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: input.email,
            fullName: input.fullName,
            phone: input.phone ?? null,
            role: Role.DOCTOR,
            passwordHash: null,
          },
        });
        const d = await tx.doctorProfile.create({
          data: {
            userId: user.id,
            specialtyId: input.specialtyId,
            title: input.title,
            bio: input.bio ?? null,
            yearsOfExperience: input.yearsOfExperience,
            consultationFee: input.consultationFee,
            slotDurationMin: input.slotDurationMin,
          },
          select: doctorSelect,
        });
        await this.audit.record(
          {
            actorId: actor.id,
            action: 'doctor.create',
            entity: 'DoctorProfile',
            entityId: d.id,
            metadata: { email: input.email },
            ip: actor.ip,
          },
          tx,
        );
        return d;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppException(ErrorCode.EMAIL_ALREADY_EXISTS, HttpStatus.CONFLICT);
      }
      throw err;
    }

    // After commit: best effort; the admin can resend the invite.
    await this.accountEmails.trySend('doctor invite', () =>
      this.accountEmails.sendDoctorInvite({
        id: doctor.userId,
        email: doctor.user.email,
        fullName: doctor.user.fullName,
      }),
    );
    await this.doctors.invalidateList().catch(() => undefined);
    return toAdminDoctor(doctor);
  }

  async resendInvite(actor: Actor, id: string): Promise<void> {
    const d = await this.prisma.doctorProfile.findUnique({ where: { id }, select: doctorSelect });
    if (!d) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (d.user.passwordHash !== null) {
      throw new AppException(ErrorCode.CONFLICT, HttpStatus.CONFLICT);
    }
    await this.accountEmails.sendDoctorInvite({
      id: d.userId,
      email: d.user.email,
      fullName: d.user.fullName,
    });
    await this.audit.record({
      actorId: actor.id,
      action: 'doctor.invite',
      entity: 'DoctorProfile',
      entityId: id,
      ip: actor.ip,
    });
  }

  async updateDoctor(
    actor: Actor,
    id: string,
    input: AdminDoctorUpdateInput,
  ): Promise<AdminDoctor> {
    const before = await this.prisma.doctorProfile.findUnique({
      where: { id },
      select: doctorSelect,
    });
    if (!before) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (input.specialtyId) {
      const exists = await this.prisma.specialty.count({ where: { id: input.specialtyId } });
      if (!exists) throw new AppException(ErrorCode.VALIDATION_FAILED, HttpStatus.BAD_REQUEST);
    }
    const { fullName, phone, isActive, ...profile } = input;
    // A locked doctor never takes bookings; unlocking does not reopen them automatically.
    const lockedAfter = isActive === false || (isActive === undefined && !before.user.isActive);
    if (lockedAfter) profile.isAcceptingBookings = false;

    await this.prisma.$transaction(async (tx) => {
      if (profile.slotDurationMin !== undefined) {
        // 409 if a paid visit would no longer fit the new slot length (NEXT_STEPS P2-1).
        await assertNoScheduleConflicts(
          tx,
          id,
          { slotDurationMin: profile.slotDurationMin },
          { now: new Date(), timeZone: this.config.get('CLINIC_TIMEZONE') },
        );
      }
      if (fullName !== undefined || phone !== undefined) {
        await tx.user.update({
          where: { id: before.userId },
          data: {
            ...(fullName !== undefined ? { fullName } : {}),
            ...(phone !== undefined ? { phone } : {}),
          },
        });
      }
      if (Object.keys(profile).length) {
        await tx.doctorProfile.update({ where: { id }, data: profile });
      }
      await this.audit.record(
        {
          actorId: actor.id,
          action: 'doctor.update',
          entity: 'DoctorProfile',
          entityId: id,
          metadata: { ...input },
          ip: actor.ip,
        },
        tx,
      );
    }, SCHEDULE_CHANGE_TX_OPTIONS);
    if (isActive !== undefined && isActive !== before.user.isActive) {
      await this.users.setActive(actor, before.userId, isActive);
    }

    const after = await this.getDoctor(id);
    const slotsAffected =
      after.slotDurationMin !== before.slotDurationMin ||
      after.isAcceptingBookings !== before.isAcceptingBookings;
    if (slotsAffected) {
      await this.bookingJobs.regenerateDoctorSlots(id).catch((err: unknown) => {
        // The daily generate-slots run reconciles every doctor anyway.
        this.logger.error(`Could not enqueue slot regeneration for doctor ${id}: ${String(err)}`);
      });
    }
    await this.doctors.invalidateList().catch(() => undefined);
    return after;
  }

  /**
   * DELETE /admin/doctors/:id is a soft delete: appointments, reviews and payments keep their
   * history, so the account is locked and stops taking bookings instead.
   */
  async deactivateDoctor(actor: Actor, id: string): Promise<AdminDoctor> {
    return this.updateDoctor(actor, id, { isActive: false });
  }
}
