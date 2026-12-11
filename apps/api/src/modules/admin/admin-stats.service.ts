import { Injectable } from '@nestjs/common';
import {
  type RevenuePoint,
  type RevenueQuery,
  type StatsOverview,
  type StatsRangeQuery,
} from '@medibook/shared';
import { Prisma } from '@prisma/client';
import { addDays, clinicDayRangeUtc, toClinicDate } from '../../common/time/clinic-time';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';

const DEFAULT_RANGE_DAYS = 30;
/** Keeps a day-grouped chart and the queries bounded. */
const MAX_RANGE_DAYS = 366;

/** Money that stayed with the clinic: refunded or refunding amounts are excluded. */
// Payment.paidAt is a UTC timestamp without zone: `AT TIME ZONE 'UTC'` makes comparisons with
// instants independent of the session TimeZone.
const REVENUE_STATUSES = Prisma.sql`('SUCCEEDED', 'REFUNDED')`;
/** Appointments that reached CONFIRMED (a cancelled one counts only if it had been confirmed). */
const BOOKED_FILTER = Prisma.sql`(a.status::text IN ('CONFIRMED','CHECKED_IN','COMPLETED','NO_SHOW')
  OR (a.status::text = 'CANCELLED' AND a."confirmedAt" IS NOT NULL))`;

interface Range {
  from: string;
  to: string;
  start: Date;
  end: Date;
}

/**
 * Admin statistics (SYSTEM_DESIGN 2.3). Revenue is attributed to the clinic-local day the payment
 * was made; appointment counts to the day of the visit. Rates are over appointments that reached
 * CONFIRMED.
 */
@Injectable()
export class AdminStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  private get tz(): string {
    return this.config.get('CLINIC_TIMEZONE');
  }

  range(query: StatsRangeQuery): Range {
    const today = toClinicDate(new Date(), this.tz);
    let to = query.to ?? today;
    let from = query.from ?? addDays(to, -(DEFAULT_RANGE_DAYS - 1));
    if (from > to) [from, to] = [to, from];
    if (addDays(from, MAX_RANGE_DAYS) <= to) from = addDays(to, -(MAX_RANGE_DAYS - 1));
    return {
      from,
      to,
      start: clinicDayRangeUtc(from, this.tz).start,
      end: clinicDayRangeUtc(to, this.tz).end,
    };
  }

  async overview(query: StatsRangeQuery): Promise<StatsOverview> {
    const r = this.range(query);
    const [revenueRow] = await this.prisma.$queryRaw<{ revenue: bigint | null }[]>`
      SELECT SUM(p.amount - p."refundedAmount") AS revenue FROM "Payment" p
      WHERE p.status::text IN ${REVENUE_STATUSES} AND (p."paidAt" AT TIME ZONE 'UTC') >= ${r.start} AND (p."paidAt" AT TIME ZONE 'UTC') < ${r.end}`;

    const [counts] = await this.prisma.$queryRaw<
      { total: bigint; completed: bigint; cancelled: bigint; no_show: bigint }[]
    >`
      SELECT COUNT(*) AS total,
        COUNT(*) FILTER (WHERE a.status::text = 'COMPLETED') AS completed,
        COUNT(*) FILTER (WHERE a.status::text = 'CANCELLED') AS cancelled,
        COUNT(*) FILTER (WHERE a.status::text = 'NO_SHOW') AS no_show
      FROM "Appointment" a JOIN "Slot" s ON s.id = a."slotId"
      WHERE ${BOOKED_FILTER} AND s."startAt" >= ${r.start} AND s."startAt" < ${r.end}`;

    const bySpecialty = await this.prisma.$queryRaw<
      { specialty_id: string; name: string; count: bigint }[]
    >`
      SELECT sp.id AS specialty_id, sp.name, COUNT(*) AS count
      FROM "Appointment" a
        JOIN "Slot" s ON s.id = a."slotId"
        JOIN "DoctorProfile" d ON d.id = a."doctorId"
        JOIN "Specialty" sp ON sp.id = d."specialtyId"
      WHERE ${BOOKED_FILTER} AND s."startAt" >= ${r.start} AND s."startAt" < ${r.end}
      GROUP BY sp.id, sp.name ORDER BY count DESC, sp.name`;

    const topDoctors = await this.prisma.$queryRaw<
      {
        doctor_id: string;
        full_name: string;
        appointments: bigint;
        revenue: bigint | null;
        rating_avg: number;
      }[]
    >`
      SELECT d.id AS doctor_id, u."fullName" AS full_name, d."ratingAvg" AS rating_avg,
        COUNT(DISTINCT a.id) AS appointments,
        (SELECT SUM(p.amount - p."refundedAmount") FROM "Payment" p
           JOIN "Appointment" a2 ON a2.id = p."appointmentId"
          WHERE a2."doctorId" = d.id AND p.status::text IN ${REVENUE_STATUSES}
            AND (p."paidAt" AT TIME ZONE 'UTC') >= ${r.start} AND (p."paidAt" AT TIME ZONE 'UTC') < ${r.end}) AS revenue
      FROM "Appointment" a
        JOIN "Slot" s ON s.id = a."slotId"
        JOIN "DoctorProfile" d ON d.id = a."doctorId"
        JOIN "User" u ON u.id = d."userId"
      WHERE ${BOOKED_FILTER} AND s."startAt" >= ${r.start} AND s."startAt" < ${r.end}
      GROUP BY d.id, u."fullName", d."ratingAvg"
      ORDER BY appointments DESC, revenue DESC NULLS LAST LIMIT 5`;

    const total = Number(counts?.total ?? 0);
    const cancelled = Number(counts?.cancelled ?? 0);
    const noShow = Number(counts?.no_show ?? 0);
    const rate = (n: number) => (total ? Math.round((n / total) * 10_000) / 10_000 : 0);
    return {
      from: r.from,
      to: r.to,
      revenue: Number(revenueRow?.revenue ?? 0),
      appointments: total,
      completed: Number(counts?.completed ?? 0),
      cancelled,
      noShow,
      cancelRate: rate(cancelled),
      noShowRate: rate(noShow),
      bySpecialty: bySpecialty.map((s) => ({
        specialtyId: s.specialty_id,
        name: s.name,
        count: Number(s.count),
      })),
      topDoctors: topDoctors.map((d) => ({
        doctorId: d.doctor_id,
        fullName: d.full_name,
        appointments: Number(d.appointments),
        revenue: Number(d.revenue ?? 0),
        ratingAvg: Number(d.rating_avg),
      })),
    };
  }

  /** One point per day or month in the range, zero-filled so charts have no gaps. */
  async revenue(query: RevenueQuery): Promise<RevenuePoint[]> {
    const r = this.range(query);
    const fmt = query.groupBy === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD';
    // Payment.paidAt is a UTC timestamp without zone; Slot.startAt is timestamptz.
    const paidLocal = Prisma.sql`to_char((p."paidAt" AT TIME ZONE 'UTC') AT TIME ZONE ${this.tz}, ${fmt})`;
    const visitLocal = Prisma.sql`to_char(s."startAt" AT TIME ZONE ${this.tz}, ${fmt})`;

    const money = await this.prisma.$queryRaw<{ period: string; revenue: bigint }[]>`
      SELECT ${paidLocal} AS period, SUM(p.amount - p."refundedAmount") AS revenue
      FROM "Payment" p
      WHERE p.status::text IN ${REVENUE_STATUSES} AND (p."paidAt" AT TIME ZONE 'UTC') >= ${r.start} AND (p."paidAt" AT TIME ZONE 'UTC') < ${r.end}
      GROUP BY 1`;
    const visits = await this.prisma.$queryRaw<{ period: string; count: bigint }[]>`
      SELECT ${visitLocal} AS period, COUNT(*) AS count
      FROM "Appointment" a JOIN "Slot" s ON s.id = a."slotId"
      WHERE ${BOOKED_FILTER} AND s."startAt" >= ${r.start} AND s."startAt" < ${r.end}
      GROUP BY 1`;

    const revenueBy = new Map(money.map((m) => [m.period, Number(m.revenue)]));
    const visitsBy = new Map(visits.map((v) => [v.period, Number(v.count)]));
    const periods: string[] = [];
    for (let d = r.from; d <= r.to; d = addDays(d, 1)) {
      const key = query.groupBy === 'month' ? d.slice(0, 7) : d;
      if (periods[periods.length - 1] !== key) periods.push(key);
    }
    return periods.map((period) => ({
      period,
      revenue: revenueBy.get(period) ?? 0,
      appointments: visitsBy.get(period) ?? 0,
    }));
  }
}
