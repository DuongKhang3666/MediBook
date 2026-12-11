import { randomBytes } from 'node:crypto';

import {
  AppointmentStatus,
  NotificationType,
  PaymentProvider,
  PaymentStatus,
  PrismaClient,
  Role,
  SlotStatus,
} from '@prisma/client';

import {
  addDays,
  clinicDateOf,
  computeSlots,
  overlaps,
  type TimeRange,
  type WeeklyShift,
} from '../src/modules/slots/slot-computation';

/**
 * Demo data for local screenshots and dashboards (30 days of history + the next week).
 * Dev only. Safe to re-run: it deletes the previous demo rows first, then rebuilds them with the
 * same pseudo-random plan (seeded PRNG), so the counts printed at the end do not change.
 *
 * Demo rows are marked by: Appointment.code starts with "MB0" (real codes never contain "0"),
 * Payment.txnRef starts with "MBSEED", Notification.dedupeKey starts with "seed:",
 * AuditLog.metadata.seed = true. Slots are shared with the system and are never deleted.
 */

const prisma = new PrismaClient();

const TIME_ZONE = 'Asia/Ho_Chi_Minh';
const ADMIN_EMAIL = 'admin@medibook.local';
const DEMO_EMAIL_SUFFIX = '@medibook.local';
const DEMO_CODE_PREFIX = 'MB0';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 7;
const DEMO_TXN_PREFIX = 'MBSEED';
const SEED_DEDUPE_PREFIX = 'seed:';
const RANDOM_SEED = 42;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Past slots are taken from this many days before now, so every payment falls in the last 30 days. */
const PAST_WINDOW_DAYS = 25;
const PAST_TARGET = 52;
const TODAY_CONFIRMED_TARGET = 3;
const NEXT_WEEK_TARGET = 10;

const LIVE_STATUSES: AppointmentStatus[] = [
  AppointmentStatus.PENDING_PAYMENT,
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.CHECKED_IN,
  AppointmentStatus.COMPLETED,
];

const REASONS: readonly string[] = [
  'Ho, sốt nhẹ 2 ngày',
  'Đau họng, khó nuốt',
  'Đau đầu, chóng mặt',
  'Khám sức khỏe định kỳ',
  'Nổi mẩn đỏ, ngứa',
  'Đau bụng âm ỉ',
  'Tái khám sau điều trị',
  'Đau răng, ê buốt khi ăn lạnh',
  'Huyết áp cao, cần kiểm tra lại',
];

const DOCTOR_NOTES: readonly string[] = [
  'Viêm họng cấp, kê kháng sinh 5 ngày, tái khám nếu sốt.',
  'Huyết áp ổn định, tiếp tục theo dõi chế độ ăn ít muối.',
  'Men gan tăng nhẹ, hẹn xét nghiệm lại sau 1 tháng.',
  'Viêm da nhẹ, kê kem bôi ngày 2 lần, tránh nắng gắt.',
  'Răng sâu mức độ nhẹ, đã trám, hẹn lấy cao răng định kỳ.',
  'Sức khỏe ổn định, bổ sung vitamin theo liều đã kê.',
];

const REVIEW_COMMENTS: readonly string[] = [
  'Bác sĩ khám kỹ, giải thích rõ ràng, rất hài lòng.',
  'Phòng khám sạch sẽ, không phải chờ lâu.',
  'Tư vấn tận tình, đúng giờ đã đặt.',
  'Lịch khám dễ đặt, bác sĩ nhẹ nhàng và chu đáo.',
  'Khám khá nhanh, thuốc kê đúng bệnh.',
  'Bác sĩ hướng dẫn chi tiết cách chăm sóc tại nhà.',
  'Ổn, tuy thời gian khám hơi ngắn.',
  'Sẽ quay lại tái khám ở phòng khám này.',
];

const CANCEL_REASONS: readonly string[] = [
  'Bận việc đột xuất',
  'Thay đổi lịch trình cá nhân',
  'Đã khỏi bệnh, không cần khám nữa',
  'Cần đi công tác',
  'Đặt nhầm giờ',
];

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

interface DoctorRow {
  readonly id: string;
  readonly label: string;
  readonly fee: number;
  readonly slotDurationMin: number;
  readonly shifts: WeeklyShift[];
}

interface PatientRow {
  readonly profileId: string;
  readonly userId: string;
  /** Live appointments already on this patient's calendar (real or planned in this run). */
  readonly busy: TimeRange[];
}

interface Candidate {
  readonly doctor: DoctorRow;
  readonly startAt: Date;
  readonly endAt: Date;
}

interface Plan {
  readonly candidate: Candidate;
  readonly patient: PatientRow;
  readonly status: AppointmentStatus;
}

interface PlanContext {
  readonly rng: () => number;
  readonly patients: PatientRow[];
  readonly takenSlots: Set<string>;
  readonly plans: Plan[];
}

interface Timing {
  readonly confirmedAt: Date;
  readonly createdAt: Date;
  readonly checkedInAt: Date | null;
  readonly completedAt: Date | null;
  readonly cancelledAt: Date | null;
  readonly cancelledById: string | null;
  readonly cancelReason: string | null;
  readonly doctorNotes: string | null;
}

/** mulberry32: small seeded PRNG so every run picks the same demo plan. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const current = copy[i] as T;
    copy[i] = copy[j] as T;
    copy[j] = current;
  }
  return copy;
}

function pickOne(items: readonly string[], rng: () => number): string {
  return items[Math.floor(rng() * items.length)] ?? items[0] ?? '';
}

function slotKey(doctorId: string, startAt: Date): string {
  return `${doctorId}|${startAt.toISOString()}`;
}

/** Appointment.code: "MB0" + 7 chars from the human-friendly alphabet (crypto random). */
function generateCode(used: Set<string>): string {
  for (;;) {
    let code = DEMO_CODE_PREFIX;
    for (const byte of randomBytes(CODE_LENGTH)) {
      code += CODE_ALPHABET.charAt(byte % CODE_ALPHABET.length);
    }
    if (!used.has(code)) {
      used.add(code);
      return code;
    }
  }
}

function generateTxnRef(): string {
  return `${DEMO_TXN_PREFIX}${randomBytes(6).toString('hex').toUpperCase()}`;
}

function formatMoneyVnd(amount: number): string {
  return `${amount.toLocaleString('vi-VN')}đ`;
}

async function loadDoctors(): Promise<DoctorRow[]> {
  const profiles = await prisma.doctorProfile.findMany({
    where: { user: { role: Role.DOCTOR, email: { endsWith: DEMO_EMAIL_SUFFIX } } },
    orderBy: { user: { email: 'asc' } },
    select: {
      id: true,
      title: true,
      consultationFee: true,
      slotDurationMin: true,
      user: { select: { fullName: true } },
      schedules: { select: { dayOfWeek: true, startTime: true, endTime: true, isActive: true } },
    },
  });
  return profiles.map((profile) => ({
    id: profile.id,
    label: `${profile.title} ${profile.user.fullName}`,
    fee: profile.consultationFee,
    slotDurationMin: profile.slotDurationMin,
    shifts: profile.schedules,
  }));
}

/** Removes the previous demo rows. Returns the slot ids they used so their status can be reset. */
async function clearDemoData(): Promise<string[]> {
  const previous = await prisma.appointment.findMany({
    where: { code: { startsWith: DEMO_CODE_PREFIX } },
    select: { slotId: true },
  });
  const freedSlotIds = [...new Set(previous.map((row) => row.slotId))];

  await prisma.$transaction([
    prisma.review.deleteMany({
      where: { appointment: { code: { startsWith: DEMO_CODE_PREFIX } } },
    }),
    prisma.payment.deleteMany({
      where: { appointment: { code: { startsWith: DEMO_CODE_PREFIX } } },
    }),
    prisma.appointment.deleteMany({
      where: { code: { startsWith: DEMO_CODE_PREFIX } },
    }),
    prisma.notification.deleteMany({
      where: { dedupeKey: { startsWith: SEED_DEDUPE_PREFIX } },
    }),
    prisma.auditLog.deleteMany({
      where: { metadata: { path: ['seed'], equals: true } },
    }),
  ]);
  return freedSlotIds;
}

/** Slots that only demo rows used go back to the state the rules give them (never deleted). */
async function resetFreedSlots(slotIds: string[], now: Date): Promise<void> {
  if (slotIds.length === 0) return;
  const slots = await prisma.slot.findMany({
    where: { id: { in: slotIds } },
    select: { id: true, startAt: true },
  });
  for (const slot of slots) {
    const liveCount = await prisma.appointment.count({
      where: { slotId: slot.id, status: { in: LIVE_STATUSES } },
    });
    if (liveCount > 0) continue; // real booking on this slot: leave it alone
    await prisma.slot.update({
      where: { id: slot.id },
      data: {
        status: slot.startAt.getTime() > now.getTime() ? SlotStatus.AVAILABLE : SlotStatus.BLOCKED,
      },
    });
  }
}

function buildCandidates(doctors: readonly DoctorRow[], today: string, now: Date): Candidate[] {
  const fromDate = addDays(today, -(PAST_WINDOW_DAYS + 1));
  const toDate = addDays(today, 7);
  const candidates: Candidate[] = [];
  for (const doctor of doctors) {
    const slots = computeSlots({
      shifts: doctor.shifts,
      exceptions: [],
      slotDurationMin: doctor.slotDurationMin,
      fromDate,
      toDate,
      timeZone: TIME_ZONE,
    });
    for (const slot of slots) {
      candidates.push({ doctor, startAt: slot.startAt, endAt: slot.endAt });
    }
  }
  return candidates.filter((c) => c.startAt.getTime() < now.getTime() + 7 * DAY_MS);
}

function findFreePatient(ctx: PlanContext, candidate: Candidate): PatientRow | undefined {
  const count = ctx.patients.length;
  const start = Math.floor(ctx.rng() * count);
  const range: TimeRange = { startAt: candidate.startAt, endAt: candidate.endAt };
  for (let k = 0; k < count; k++) {
    const patient = ctx.patients[(start + k) % count];
    if (patient && !patient.busy.some((busy) => overlaps(busy, range))) return patient;
  }
  return undefined;
}

function pickCandidates(
  ctx: PlanContext,
  pool: readonly Candidate[],
  target: number,
  statusFor: () => AppointmentStatus,
): void {
  let picked = 0;
  for (const candidate of pool) {
    if (picked >= target) break;
    const key = slotKey(candidate.doctor.id, candidate.startAt);
    if (ctx.takenSlots.has(key)) continue;
    const patient = findFreePatient(ctx, candidate);
    if (!patient) continue;
    ctx.takenSlots.add(key);
    patient.busy.push({ startAt: candidate.startAt, endAt: candidate.endAt });
    ctx.plans.push({ candidate, patient, status: statusFor() });
    picked++;
  }
}

function pastStatus(rng: () => number): AppointmentStatus {
  const r = rng();
  if (r < 0.65) return AppointmentStatus.COMPLETED;
  if (r < 0.8) return AppointmentStatus.NO_SHOW;
  return AppointmentStatus.CANCELLED;
}

function buildTiming(plan: Plan, rng: () => number, nowMs: number): Timing {
  const { candidate, patient, status } = plan;
  const startMs = candidate.startAt.getTime();
  const endMs = candidate.endAt.getTime();
  const base = {
    checkedInAt: null,
    completedAt: null,
    cancelledAt: null,
    cancelledById: null,
    cancelReason: null,
    doctorNotes: null,
  };

  let confirmedMs: number;
  let extra: Partial<Timing> = {};
  switch (status) {
    case AppointmentStatus.COMPLETED:
      confirmedMs = startMs - (1 + Math.floor(rng() * 5)) * DAY_MS;
      extra = {
        checkedInAt: new Date(startMs - 10 * MINUTE_MS),
        completedAt: new Date(endMs),
        doctorNotes: pickOne(DOCTOR_NOTES, rng),
      };
      break;
    case AppointmentStatus.NO_SHOW:
      confirmedMs = startMs - (1 + Math.floor(rng() * 5)) * DAY_MS;
      break;
    case AppointmentStatus.CANCELLED: {
      const cancelledMs = startMs - (1 + Math.floor(rng() * 3)) * DAY_MS;
      confirmedMs = cancelledMs - DAY_MS;
      extra = {
        cancelledAt: new Date(cancelledMs),
        cancelledById: patient.userId,
        cancelReason: pickOne(CANCEL_REASONS, rng),
      };
      break;
    }
    case AppointmentStatus.CHECKED_IN:
      confirmedMs = startMs - DAY_MS;
      extra = { checkedInAt: new Date(startMs) };
      break;
    default:
      // CONFIRMED in the future: booked 1 to 48 hours ago.
      confirmedMs = nowMs - (1 + Math.floor(rng() * 47)) * HOUR_MS;
      break;
  }

  const confirmedAt = new Date(confirmedMs);
  return {
    ...base,
    ...extra,
    confirmedAt,
    createdAt: new Date(confirmedMs - 5 * MINUTE_MS),
  };
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('seed:demo chỉ chạy ở môi trường dev, không chạy khi NODE_ENV=production.');
  }

  const now = new Date();
  const nowMs = now.getTime();
  const today = clinicDateOf(now, TIME_ZONE);
  const rng = createRng(RANDOM_SEED);

  const admin = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
    select: { id: true },
  });
  if (!admin) {
    throw new Error(`Không tìm thấy admin ${ADMIN_EMAIL}. Chạy "prisma db seed" trước.`);
  }

  const doctors = await loadDoctors();
  if (doctors.length === 0) {
    throw new Error('Không có bác sĩ demo. Chạy "prisma db seed" trước.');
  }

  const freedSlotIds = await clearDemoData();
  await resetFreedSlots(freedSlotIds, now);

  // Live state after clearing: taken slots and each patient's busy intervals.
  const patientProfiles = await prisma.patientProfile.findMany({
    where: { user: { role: Role.PATIENT, email: { endsWith: DEMO_EMAIL_SUFFIX } } },
    orderBy: { user: { email: 'asc' } },
    select: { id: true, userId: true },
  });
  const liveAppointments = await prisma.appointment.findMany({
    where: { status: { in: LIVE_STATUSES } },
    select: { patientId: true, doctorId: true, slot: { select: { startAt: true, endAt: true } } },
  });
  if (patientProfiles.length === 0) {
    throw new Error('Không có bệnh nhân demo. Chạy "prisma db seed" trước.');
  }

  const takenSlots = new Set<string>(
    liveAppointments.map((a) => slotKey(a.doctorId, a.slot.startAt)),
  );
  const patients: PatientRow[] = patientProfiles.map((profile) => ({
    profileId: profile.id,
    userId: profile.userId,
    busy: liveAppointments
      .filter((a) => a.patientId === profile.id)
      .map((a) => ({ startAt: a.slot.startAt, endAt: a.slot.endAt })),
  }));

  // Candidate pools by time window. Order of picks matters for determinism.
  const candidates = buildCandidates(doctors, today, now);
  const pastMinMs = nowMs - PAST_WINDOW_DAYS * DAY_MS;
  const pastPool = shuffle(
    candidates.filter((c) => c.startAt.getTime() >= pastMinMs && c.endAt.getTime() <= nowMs),
    rng,
  );
  const checkedInPool = shuffle(
    candidates.filter(
      (c) =>
        c.startAt.getTime() <= nowMs &&
        c.startAt.getTime() >= nowMs - 30 * MINUTE_MS &&
        c.endAt.getTime() > nowMs,
    ),
    rng,
  );
  const todayPool = shuffle(
    candidates.filter(
      (c) => c.startAt.getTime() > nowMs && clinicDateOf(c.startAt, TIME_ZONE) === today,
    ),
    rng,
  );
  const nextWeekEnd = addDays(today, 7);
  const nextWeekPool = shuffle(
    candidates.filter((c) => {
      const day = clinicDateOf(c.startAt, TIME_ZONE);
      return day > today && day <= nextWeekEnd;
    }),
    rng,
  );

  const ctx: PlanContext = { rng, patients, takenSlots, plans: [] };
  pickCandidates(ctx, checkedInPool, 1, () => AppointmentStatus.CHECKED_IN);
  pickCandidates(ctx, todayPool, TODAY_CONFIRMED_TARGET, () => AppointmentStatus.CONFIRMED);
  pickCandidates(ctx, nextWeekPool, NEXT_WEEK_TARGET, () => AppointmentStatus.CONFIRMED);
  pickCandidates(ctx, pastPool, PAST_TARGET, () => pastStatus(rng));

  // Write phase.
  const usedCodes = new Set<string>();
  const counts = new Map<AppointmentStatus, number>();
  const reviewRows: {
    appointmentId: string;
    patientId: string;
    doctorId: string;
    rating: number;
    comment: string;
    createdAt: Date;
  }[] = [];
  const notificationRows: {
    userId: string;
    type: NotificationType;
    title: string;
    body: string;
    data: { appointmentId: string; paymentId: string };
    dedupeKey: string;
    readAt: Date | null;
    createdAt: Date;
  }[] = [];
  const refunds: { paymentId: string; amount: number; cancelledAt: Date }[] = [];
  const doctorIdsByProfile = new Map(doctors.map((d) => [d.id, d]));

  for (const plan of ctx.plans) {
    const { candidate, patient, status } = plan;
    const doctor = doctorIdsByProfile.get(candidate.doctor.id);
    if (!doctor) continue;
    const startMs = candidate.startAt.getTime();

    const slotStatus =
      status === AppointmentStatus.CANCELLED
        ? startMs > nowMs
          ? SlotStatus.AVAILABLE
          : SlotStatus.BLOCKED
        : SlotStatus.BOOKED;
    const slot = await prisma.slot.upsert({
      where: { doctorId_startAt: { doctorId: doctor.id, startAt: candidate.startAt } },
      create: {
        doctorId: doctor.id,
        startAt: candidate.startAt,
        endAt: candidate.endAt,
        status: slotStatus,
      },
      update: { status: slotStatus },
    });

    const timing = buildTiming(plan, rng, nowMs);
    const appointment = await prisma.appointment.create({
      data: {
        code: generateCode(usedCodes),
        patientId: patient.profileId,
        doctorId: doctor.id,
        slotId: slot.id,
        status,
        reason: pickOne(REASONS, rng),
        priceAtBooking: doctor.fee,
        holdExpiresAt: null,
        confirmedAt: timing.confirmedAt,
        checkedInAt: timing.checkedInAt,
        completedAt: timing.completedAt,
        cancelledAt: timing.cancelledAt,
        cancelledById: timing.cancelledById,
        cancelReason: timing.cancelReason,
        doctorNotes: timing.doctorNotes,
        createdAt: timing.createdAt,
      },
    });
    counts.set(status, (counts.get(status) ?? 0) + 1);

    const isRefund = status === AppointmentStatus.CANCELLED;
    const paymentCreatedAt = new Date(timing.confirmedAt.getTime() - 2 * MINUTE_MS);
    const payment = await prisma.payment.create({
      data: {
        appointmentId: appointment.id,
        provider: PaymentProvider.DEMO,
        status: isRefund ? PaymentStatus.REFUNDED : PaymentStatus.SUCCEEDED,
        amount: doctor.fee,
        currency: 'VND',
        txnRef: generateTxnRef(),
        providerTxnId: `DEMO-${randomBytes(6).toString('hex').toUpperCase()}`,
        expiresAt: new Date(paymentCreatedAt.getTime() + 15 * MINUTE_MS),
        paidAt: timing.confirmedAt,
        refundedAmount: isRefund ? doctor.fee : 0,
        failureReason: isRefund ? 'CANCELLED_BY_PATIENT' : null,
        createdAt: paymentCreatedAt,
      },
    });

    if (status === AppointmentStatus.COMPLETED && rng() < 0.7 && timing.completedAt) {
      const r = rng();
      const rating = r < 0.55 ? 5 : r < 0.85 ? 4 : 3;
      const reviewAt = Math.min(
        timing.completedAt.getTime() + (2 + Math.floor(rng() * 5)) * HOUR_MS,
        nowMs,
      );
      reviewRows.push({
        appointmentId: appointment.id,
        patientId: patient.profileId,
        doctorId: doctor.id,
        rating,
        comment: pickOne(REVIEW_COMMENTS, rng),
        createdAt: new Date(reviewAt),
      });
    }

    const timeLabel = DATE_TIME_FORMAT.format(candidate.startAt);
    if (status === AppointmentStatus.CONFIRMED) {
      notificationRows.push({
        userId: patient.userId,
        type: NotificationType.APPOINTMENT_CONFIRMED,
        title: 'Đặt lịch thành công',
        body: `Lịch khám với ${doctor.label} lúc ${timeLabel} (giờ Việt Nam) đã được xác nhận. Mã lịch ${appointment.code}.`,
        data: { appointmentId: appointment.id, paymentId: payment.id },
        dedupeKey: `${SEED_DEDUPE_PREFIX}appt-confirmed:${appointment.id}:${patient.userId}`,
        readAt: null,
        createdAt: now,
      });
    }
    if (isRefund && timing.cancelledAt) {
      notificationRows.push({
        userId: patient.userId,
        type: NotificationType.PAYMENT_REFUNDED,
        title: 'Đã hoàn tiền',
        body: `Khoản thanh toán ${formatMoneyVnd(doctor.fee)} cho lịch ${appointment.code} đã được hoàn lại.`,
        data: { appointmentId: appointment.id, paymentId: payment.id },
        dedupeKey: `${SEED_DEDUPE_PREFIX}payment-refunded:${payment.id}:${patient.userId}`,
        readAt: new Date(timing.cancelledAt.getTime() + HOUR_MS),
        createdAt: now,
      });
      refunds.push({ paymentId: payment.id, amount: doctor.fee, cancelledAt: timing.cancelledAt });
    }
  }

  if (reviewRows.length > 0) {
    await prisma.review.createMany({ data: reviewRows });
  }
  if (notificationRows.length > 0) {
    await prisma.notification.createMany({ data: notificationRows });
  }
  const auditRows = refunds.slice(0, 3).map((refund) => ({
    actorId: admin.id,
    action: 'payment.refund',
    entity: 'Payment',
    entityId: refund.paymentId,
    metadata: { seed: true, amount: refund.amount },
    createdAt: new Date(refund.cancelledAt.getTime() + HOUR_MS),
  }));
  if (auditRows.length > 0) {
    await prisma.auditLog.createMany({ data: auditRows });
  }

  // Rating cache on every doctor profile (demo reviews are the only reviews in dev data).
  for (const doctor of doctors) {
    const agg = await prisma.review.aggregate({
      where: { doctorId: doctor.id },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const ratingCount = agg._count._all;
    const ratingAvg =
      ratingCount > 0 && agg._avg.rating !== null ? Math.round(agg._avg.rating * 10) / 10 : 0;
    await prisma.doctorProfile.update({
      where: { id: doctor.id },
      data: { ratingAvg, ratingCount },
    });
  }

  // Summary.
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  console.log(`Demo appointments: ${total}`);
  for (const status of Object.values(AppointmentStatus)) {
    const n = counts.get(status);
    if (n) console.log(`  ${status}: ${n}`);
  }
  console.log(
    `Demo reviews: ${reviewRows.length}, notifications: ${notificationRows.length}, audit rows: ${auditRows.length}`,
  );

  const since = new Date(nowMs - 30 * DAY_MS);
  const paid = await prisma.payment.findMany({
    where: {
      status: { in: [PaymentStatus.SUCCEEDED, PaymentStatus.REFUNDED] },
      paidAt: { gte: since },
      appointment: { code: { startsWith: DEMO_CODE_PREFIX } },
    },
    select: { amount: true, refundedAmount: true },
  });
  const revenue = paid.reduce((sum, p) => sum + (p.amount - p.refundedAmount), 0);
  console.log(`Doanh thu 30 ngày (demo, SUCCEEDED + REFUNDED): ${formatMoneyVnd(revenue)}`);
}

main()
  .catch((error: unknown) => {
    console.error('Seed demo failed:', error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
