import { createHash } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type DoctorDetail,
  type DoctorListQuery,
  type DoctorReview,
  type DoctorSummary,
  ErrorCode,
  type PaginationMeta,
  type PaginationQuery,
  SlotStatus,
} from '@medibook/shared';
import { type Prisma } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { clinicDayRangeUtc } from '../../common/time/clinic-time';
import { AppConfigService } from '../../config/app-config.service';
import { CacheService } from '../../infra/cache/cache.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  doctorDetailSelect,
  doctorSummarySelect,
  toDoctorDetail,
  toDoctorReview,
  toDoctorSummary,
} from './doctor.mapper';

/** Doctor list cache (SYSTEM_DESIGN 15): 60s, keyed by a hash of the filters. */
export const DOCTOR_LIST_CACHE_PREFIX = 'doctors:list:';
const LIST_TTL_SECONDS = 60;

export interface Page<T> {
  data: T[];
  meta: PaginationMeta;
}

@Injectable()
export class DoctorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly config: AppConfigService,
  ) {}

  list(query: DoctorListQuery): Promise<Page<DoctorSummary>> {
    const key = createHash('sha1').update(JSON.stringify(query)).digest('hex');
    return this.cache.getOrSet(`${DOCTOR_LIST_CACHE_PREFIX}${key}`, LIST_TTL_SECONDS, () =>
      this.loadList(query),
    );
  }

  /** Doctor-facing changes call this so patients see new fees/availability quickly. */
  invalidateList(): Promise<void> {
    return this.cache.invalidatePrefix(DOCTOR_LIST_CACHE_PREFIX);
  }

  async getById(id: string): Promise<DoctorDetail> {
    const row = await this.prisma.doctorProfile.findFirst({
      where: { id, user: { isActive: true } },
      select: doctorDetailSelect,
    });
    if (!row) throw doctorNotFound();
    return toDoctorDetail(row);
  }

  async listReviews(doctorId: string, page: PaginationQuery): Promise<Page<DoctorReview>> {
    await this.getById(doctorId);
    const where = { doctorId } satisfies Prisma.ReviewWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
        select: {
          id: true,
          rating: true,
          comment: true,
          createdAt: true,
          patient: { select: { user: { select: { fullName: true } } } },
        },
      }),
      this.prisma.review.count({ where }),
    ]);
    return {
      data: rows.map(toDoctorReview),
      meta: { page: page.page, pageSize: page.pageSize, total },
    };
  }

  private async loadList(query: DoctorListQuery): Promise<Page<DoctorSummary>> {
    const where: Prisma.DoctorProfileWhereInput = {
      user: {
        isActive: true,
        ...(query.q && { fullName: { contains: query.q, mode: 'insensitive' } }),
      },
      ...(query.specialty && { specialty: { slug: query.specialty, isActive: true } }),
      ...(query.availableOn && {
        isAcceptingBookings: true,
        slots: { some: this.bookableSlotsOn(query.availableOn) },
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.doctorProfile.findMany({
        where,
        orderBy: [{ ratingAvg: 'desc' }, { ratingCount: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: doctorSummarySelect,
      }),
      this.prisma.doctorProfile.count({ where }),
    ]);
    return {
      data: rows.map(toDoctorSummary),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  /**
   * AVAILABLE slots on a clinic-local day that are not too soon to book. Redis holds are
   * ignored here (a filter hint, not a guarantee); the slot grid shows the exact state.
   */
  private bookableSlotsOn(date: string): Prisma.SlotWhereInput {
    const { start, end } = clinicDayRangeUtc(date, this.config.get('CLINIC_TIMEZONE'));
    const earliest = new Date(Date.now() + this.config.get('BOOKING_MIN_LEAD_MINUTES') * 60_000);
    return {
      status: SlotStatus.AVAILABLE,
      startAt: { gte: start > earliest ? start : earliest, lt: end },
    };
  }
}

export function doctorNotFound(): AppException {
  return new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Doctor not found');
}
