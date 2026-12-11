import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type AvailabilityResponse, type DoctorSlotsResponse, ErrorCode } from '@medibook/shared';
import { SlotStatus } from '@prisma/client';
import type Redis from 'ioredis';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { REDIS } from '../../infra/redis/redis.module';
import { Clock } from './clock';
import { addDays, isValidDateString, monthBounds, startOfClinicDay } from './slot-computation';
import { slotHoldKey } from './slot-hold';
import { type BookingWindow, bookingWindow, toSlotView } from './slot-view';

/** Public slot reads (SYSTEM_DESIGN 6.2, 12.2): DB status merged with Redis holds. */
@Injectable()
export class SlotsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async getDaySlots(doctorId: string, date: string, userId?: string): Promise<DoctorSlotsResponse> {
    if (!isValidDateString(date)) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        'Ngày không hợp lệ',
      );
    }
    const doctor = await this.findActiveDoctor(doctorId);
    const now = this.clock.now();
    const timeZone = this.config.get('CLINIC_TIMEZONE');

    const slots = await this.prisma.slot.findMany({
      where: {
        doctorId,
        startAt: {
          gte: startOfClinicDay(date, timeZone),
          lt: startOfClinicDay(addDays(date, 1), timeZone),
        },
      },
      select: { id: true, startAt: true, endAt: true, status: true },
      orderBy: { startAt: 'asc' },
    });
    const holds = await this.getHolds(slots.map((s) => s.id));
    const ctx = {
      window: this.window(now),
      userId,
      doctorAcceptingBookings: doctor.isAcceptingBookings,
    };
    return {
      date,
      timezone: timeZone,
      serverNow: now.toISOString(),
      slots: slots.map((s, i) => toSlotView(s, holds[i], ctx)),
    };
  }

  async getAvailability(doctorId: string, month: string): Promise<AvailabilityResponse> {
    const doctor = await this.findActiveDoctor(doctorId);
    if (!doctor.isAcceptingBookings) return { month, days: [] };

    const timeZone = this.config.get('CLINIC_TIMEZONE');
    const { firstDay, lastDay } = monthBounds(month);
    const window = this.window(this.clock.now());
    const from = maxDate(startOfClinicDay(firstDay, timeZone), window.earliestStart);
    const to = minDate(startOfClinicDay(addDays(lastDay, 1), timeZone), window.horizonEnd);
    if (from >= to) return { month, days: [] };

    // One grouped query for the whole month, then one MGET to drop held slots.
    const groups = await this.prisma.$queryRaw<{ day: string; ids: string[] }[]>`
      SELECT to_char("startAt" AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS day,
             array_agg(id) AS ids
      FROM "Slot"
      WHERE "doctorId" = ${doctorId}
        AND status = ${SlotStatus.AVAILABLE}::"SlotStatus"
        AND "startAt" >= ${from} AND "startAt" < ${to}
      GROUP BY 1
      ORDER BY 1`;
    const held = await this.getHolds(groups.flatMap((g) => g.ids));
    let offset = 0;
    const days: AvailabilityResponse['days'] = [];
    for (const g of groups) {
      const free = g.ids.filter((_, i) => !held[offset + i]).length;
      offset += g.ids.length;
      if (free > 0) days.push({ date: g.day, availableCount: free });
    }
    return { month, days };
  }

  private window(now: Date): BookingWindow {
    return bookingWindow(now, {
      timeZone: this.config.get('CLINIC_TIMEZONE'),
      minLeadMinutes: this.config.get('BOOKING_MIN_LEAD_MINUTES'),
      openDays: this.config.get('BOOKING_OPEN_DAYS'),
    });
  }

  private async findActiveDoctor(doctorId: string): Promise<{ isAcceptingBookings: boolean }> {
    const doctor = await this.prisma.doctorProfile.findFirst({
      where: { id: doctorId, user: { isActive: true } },
      select: { isAcceptingBookings: true },
    });
    if (!doctor) {
      throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Không tìm thấy bác sĩ');
    }
    return doctor;
  }

  /** One MGET for all hold keys; result is aligned with `slotIds`. */
  private async getHolds(slotIds: readonly string[]): Promise<(string | null)[]> {
    if (slotIds.length === 0) return [];
    return this.redis.mget(slotIds.map(slotHoldKey));
  }
}

function maxDate(a: Date, b: Date): Date {
  return a > b ? a : b;
}

function minDate(a: Date, b: Date): Date {
  return a < b ? a : b;
}
