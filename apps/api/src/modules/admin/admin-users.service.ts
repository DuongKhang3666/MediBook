import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  type AdminUser,
  type AdminUserListQuery,
  ErrorCode,
  type PaginationMeta,
} from '@medibook/shared';
import { type Prisma } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { BookingJobsProducer } from '../../infra/queue/booking-jobs.producer';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { TokenService } from '../auth/token.service';
import { DoctorsService } from '../doctors/doctors.service';
import { type Actor } from './admin-catalog.service';

const userSelect = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
  isActive: true,
  emailVerifiedAt: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;
type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

const toAdminUser = (u: UserRow): AdminUser => ({
  id: u.id,
  email: u.email,
  fullName: u.fullName,
  phone: u.phone,
  role: u.role,
  isActive: u.isActive,
  emailVerified: u.emailVerifiedAt !== null,
  lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
  createdAt: u.createdAt.toISOString(),
});

@Injectable()
export class AdminUsersService {
  private readonly logger = new Logger(AdminUsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly tokens: TokenService,
    private readonly bookingJobs: BookingJobsProducer,
    private readonly doctors: DoctorsService,
  ) {}

  async list(query: AdminUserListQuery): Promise<{ data: AdminUser[]; meta: PaginationMeta }> {
    const where: Prisma.UserWhereInput = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
      ...(query.q
        ? {
            OR: [
              { fullName: { contains: query.q, mode: 'insensitive' } },
              { email: { contains: query.q, mode: 'insensitive' } },
              { phone: { contains: query.q } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return {
      data: rows.map(toAdminUser),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  /**
   * Lock or unlock. Locking bumps `tokenVersion` (access tokens die at the next request, because
   * JwtAuthGuard re-reads the user) and revokes every refresh token, in one transaction. A locked
   * doctor also stops taking bookings (existing appointments stay; an admin cancels them if needed).
   */
  async setActive(actor: Actor, userId: string, isActive: boolean): Promise<AdminUser> {
    if (userId === actor.id) {
      throw new AppException(ErrorCode.CANNOT_MODIFY_SELF, HttpStatus.CONFLICT);
    }
    let closedDoctorId: string | null = null;
    const row = await this.prisma.$transaction(async (tx) => {
      const exists = await tx.user.findUnique({
        where: { id: userId },
        select: { isActive: true },
      });
      if (!exists) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
      const updated = await tx.user.update({
        where: { id: userId },
        data: isActive ? { isActive: true } : { isActive: false, tokenVersion: { increment: 1 } },
        select: userSelect,
      });
      if (!isActive) {
        await this.tokens.revokeAllForUser(userId, tx);
        const doctor = await tx.doctorProfile.findUnique({
          where: { userId },
          select: { id: true, isAcceptingBookings: true },
        });
        if (doctor?.isAcceptingBookings) {
          await tx.doctorProfile.update({
            where: { id: doctor.id },
            data: { isAcceptingBookings: false },
          });
          closedDoctorId = doctor.id;
        }
      }
      if (exists.isActive !== isActive) {
        await this.audit.record(
          {
            actorId: actor.id,
            action: isActive ? 'user.unlock' : 'user.lock',
            entity: 'User',
            entityId: userId,
            ip: actor.ip,
          },
          tx,
        );
      }
      return updated;
    });
    if (closedDoctorId) {
      const doctorId = closedDoctorId;
      await this.bookingJobs.regenerateDoctorSlots(doctorId).catch((err: unknown) => {
        this.logger.error(
          `Could not enqueue slot regeneration for doctor ${doctorId}: ${String(err)}`,
        );
      });
      await this.doctors.invalidateList().catch(() => undefined);
    }
    return toAdminUser(row);
  }
}
