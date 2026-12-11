import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ErrorCode, type HoldRequest, type HoldResponse } from '@medibook/shared';
import { AppointmentStatus, Prisma, SlotStatus } from '@prisma/client';
import type Redis from 'ioredis';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { REDIS } from '../../infra/redis/redis.module';
import { type SlotRoomRef } from '../realtime/realtime-emitter';
import { Clock } from '../slots/clock';
import { patientHoldValue, releaseHoldIfOwner, slotHoldKey } from '../slots/slot-hold';
import { bookingWindow } from '../slots/slot-view';
import { generateAppointmentCode, newAppointmentId } from './booking-ids';
import { expirePendingPayments, lockPaymentsOf } from './booking-locks';
import { HoldSideEffects, type HoldRef } from './hold-side-effects';
import { isUniqueViolation } from './prisma-errors';

type Tx = Prisma.TransactionClient;

const TX_OPTIONS = { maxWait: 5_000, timeout: 10_000 } as const;
/** Appointment code collisions are astronomically rare; retry the whole transaction a few times. */
const MAX_CODE_ATTEMPTS = 3;

interface BookableSlot extends SlotRoomRef {
  endAt: Date;
  fee: number;
}

interface HoldTxResult {
  /** The patient's previous holds, cancelled (one hold per patient). */
  replaced: HoldRef[];
  /** Other patients' holds on this slot past holdExpiresAt + GRACE, expired here. */
  stale: HoldRef[];
}

interface HoldTxInput {
  appointmentId: string;
  userId: string;
  patientId: string;
  slot: BookableSlot;
  reason: string | null;
  now: Date;
  holdExpiresAt: Date;
  graceMs: number;
}

/**
 * Hold and release (SYSTEM_DESIGN 6.3, 6.4, 6.6). Three layers keep a slot single-booked:
 * 1. Redis `SET slot:hold:{slotId} NX PX` (this service),
 * 2. partial unique index `appointment_active_slot_uniq` (the INSERT below),
 * 3. conditional `Slot AVAILABLE -> BOOKED` at confirmation (AppointmentLifecycleService).
 */
@Injectable()
export class HoldService {
  private readonly logger = new Logger(HoldService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    private readonly effects: HoldSideEffects,
  ) {}

  async hold(user: AuthPrincipal, input: HoldRequest): Promise<HoldResponse> {
    const now = this.clock.now();
    const ttlMs = this.config.get('BOOKING_HOLD_TTL_SECONDS') * 1000;
    const graceMs = this.config.get('BOOKING_HOLD_GRACE_SECONDS') * 1000;

    const patient = await this.prisma.patientProfile.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!patient) {
      throw new AppException(ErrorCode.FORBIDDEN, HttpStatus.FORBIDDEN, 'Không có hồ sơ bệnh nhân');
    }
    // 1. Validate (re-checked under lock in the transaction).
    const slot = await this.loadBookableSlot(input.slotId, now);

    // Same patient clicking the same slot again while the hold is live: return that hold.
    const current = await this.findOwnLiveHold(slot.id, patient.id, user.id, now);
    if (current) return current;

    // 3-4. Layer 1: Redis. TTL covers the grace period for late IPNs.
    const appointmentId = newAppointmentId();
    const key = slotHoldKey(slot.id);
    const value = patientHoldValue(appointmentId, user.id);
    const acquired = await this.redis.set(key, value, 'PX', ttlMs + graceMs, 'NX');
    if (acquired !== 'OK') throw slotAlreadyHeld();

    const holdExpiresAt = new Date(now.getTime() + ttlMs);
    let result: HoldTxResult;
    try {
      // 2 + 5. Replace the patient's previous hold and insert, atomically.
      result = await this.runHoldTx({
        appointmentId,
        userId: user.id,
        patientId: patient.id,
        slot,
        reason: input.reason?.trim() || null,
        now,
        holdExpiresAt,
        graceMs,
      });
    } catch (err) {
      const released = await releaseHoldIfOwner(this.redis, key, value).catch((e: unknown) => {
        this.logger.warn(`Failed to release hold after rollback: ${(e as Error).message}`);
        return false;
      });
      // While our key existed, another holder's release may have skipped `slot:released`
      // (it only announces slots nobody holds): announce it now so no client keeps a stale HELD.
      if (released) await this.effects.afterAbortedHold(slot);
      if (isUniqueViolation(err)) throw slotAlreadyHeld(); // layer 2 caught it
      throw err;
    }

    // 6-7. After commit.
    for (const old of result.replaced) {
      await this.effects.afterReleased(old, AppointmentStatus.CANCELLED);
    }
    for (const old of result.stale)
      await this.effects.afterReleased(old, AppointmentStatus.EXPIRED);
    await this.effects.afterHeld(
      { appointmentId, userId: user.id, slot },
      holdExpiresAt,
      ttlMs + graceMs,
    );
    return {
      appointmentId,
      holdExpiresAt: holdExpiresAt.toISOString(),
      serverNow: now.toISOString(),
    };
  }

  /**
   * DELETE /appointments/:id/hold (SYSTEM_DESIGN 6.6). Idempotent: releasing a hold that is
   * already cancelled or expired succeeds without side effects on the slot.
   */
  async release(user: AuthPrincipal, appointmentId: string): Promise<void> {
    const appt = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: {
        id: true,
        patient: { select: { userId: true } },
        slot: { select: { id: true, doctorId: true, startAt: true } },
      },
    });
    // Someone else's appointment is reported like a missing one (no existence leak), as in
    // GET /appointments/:id.
    if (!appt || appt.patient.userId !== user.id) {
      throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Không tìm thấy');
    }
    const now = this.clock.now();
    const released = await this.prisma.$transaction(async (tx) => {
      // Lock order Payment -> Appointment (see booking-locks.ts): a racing IPN cannot deadlock us.
      await lockPaymentsOf(tx, [appt.id]);
      const { count } = await tx.appointment.updateMany({
        where: { id: appt.id, status: AppointmentStatus.PENDING_PAYMENT },
        data: { status: AppointmentStatus.CANCELLED, cancelledAt: now, cancelledById: user.id },
      });
      if (count === 1) await expirePendingPayments(tx, [appt.id]);
      return count === 1;
    }, TX_OPTIONS);

    const ref: HoldRef = { appointmentId: appt.id, userId: user.id, slot: appt.slot };
    if (released) {
      await this.effects.afterReleased(ref, AppointmentStatus.CANCELLED);
      return;
    }
    const after = await this.prisma.appointment.findUniqueOrThrow({
      where: { id: appt.id },
      select: { status: true },
    });
    if (
      after.status === AppointmentStatus.CANCELLED ||
      after.status === AppointmentStatus.EXPIRED
    ) {
      await this.effects.releaseKeys(ref); // keys are ours only: harmless if already gone
      return;
    }
    throw new AppException(
      ErrorCode.APPOINTMENT_NOT_CANCELLABLE,
      HttpStatus.CONFLICT,
      'Lịch hẹn đã được xác nhận, không còn là giữ chỗ',
    );
  }

  private async loadBookableSlot(slotId: string, now: Date): Promise<BookableSlot> {
    const slot = await this.prisma.slot.findUnique({
      where: { id: slotId },
      select: {
        id: true,
        doctorId: true,
        startAt: true,
        endAt: true,
        status: true,
        doctor: {
          select: {
            consultationFee: true,
            isAcceptingBookings: true,
            user: { select: { isActive: true } },
          },
        },
      },
    });
    if (!slot) {
      throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'Không tìm thấy khung giờ');
    }
    if (
      slot.status !== SlotStatus.AVAILABLE ||
      !slot.doctor.isAcceptingBookings ||
      !slot.doctor.user.isActive
    ) {
      throw slotNotAvailable();
    }
    const window = bookingWindow(now, {
      timeZone: this.config.get('CLINIC_TIMEZONE'),
      minLeadMinutes: this.config.get('BOOKING_MIN_LEAD_MINUTES'),
      openDays: this.config.get('BOOKING_OPEN_DAYS'),
    });
    if (slot.startAt < window.earliestStart) {
      throw new AppException(
        ErrorCode.SLOT_TOO_SOON,
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Khung giờ quá gần thời điểm hiện tại',
      );
    }
    if (slot.startAt >= window.horizonEnd) throw slotNotAvailable();
    return {
      id: slot.id,
      doctorId: slot.doctorId,
      startAt: slot.startAt,
      endAt: slot.endAt,
      fee: slot.doctor.consultationFee,
    };
  }

  private async findOwnLiveHold(
    slotId: string,
    patientId: string,
    userId: string,
    now: Date,
  ): Promise<HoldResponse | null> {
    const appt = await this.prisma.appointment.findFirst({
      where: {
        slotId,
        patientId,
        status: AppointmentStatus.PENDING_PAYMENT,
        holdExpiresAt: { gt: now },
      },
      select: { id: true, holdExpiresAt: true },
    });
    if (!appt?.holdExpiresAt) return null;
    const value = await this.redis.get(slotHoldKey(slotId));
    if (value !== patientHoldValue(appt.id, userId)) return null;
    return {
      appointmentId: appt.id,
      holdExpiresAt: appt.holdExpiresAt.toISOString(),
      serverNow: now.toISOString(),
    };
  }

  private async runHoldTx(input: HoldTxInput): Promise<HoldTxResult> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction((tx) => this.holdTx(tx, input), TX_OPTIONS);
      } catch (err) {
        if (attempt < MAX_CODE_ATTEMPTS && isUniqueViolation(err, 'code')) continue;
        throw err;
      }
    }
  }

  /**
   * Lock order Payment -> Appointment -> Slot (booking-locks.ts): appointments this transaction
   * ends (the patient's previous hold, stale holds of the slot) are selected first, their
   * payments locked, then transitioned conditionally; the slot is locked last.
   */
  private async holdTx(tx: Tx, input: HoldTxInput): Promise<HoldTxResult> {
    const { slot, now } = input;
    // Serialises this patient's holds, so "one hold per patient" holds even for parallel requests
    // (only hold transactions create PENDING_PAYMENT appointments for a patient).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`hold:${input.patientId}`}, 0))`;

    // Candidates: the patient's previous hold(s), and holds of this slot past holdExpiresAt +
    // GRACE (housekeeping for a missed expire job).
    const cutoff = new Date(now.getTime() - input.graceMs);
    const candidates = await tx.appointment.findMany({
      where: {
        status: AppointmentStatus.PENDING_PAYMENT,
        OR: [{ patientId: input.patientId }, { slotId: slot.id, holdExpiresAt: { lt: cutoff } }],
      },
      select: {
        id: true,
        patientId: true,
        patient: { select: { userId: true } },
        slot: { select: { id: true, doctorId: true, startAt: true } },
      },
    });
    const mine = candidates.filter((a) => a.patientId === input.patientId);
    const others = candidates.filter((a) => a.patientId !== input.patientId);
    await lockPaymentsOf(
      tx,
      candidates.map((a) => a.id),
    );

    const replacedIds = await this.transitionPending(
      tx,
      mine.map((a) => a.id),
      AppointmentStatus.CANCELLED,
      input,
    );
    const staleIds = await this.transitionPending(
      tx,
      others.map((a) => a.id),
      AppointmentStatus.EXPIRED,
      input,
    );
    await expirePendingPayments(tx, [...replacedIds, ...staleIds]);

    // Slot regeneration may have blocked the slot since we read it. FOR SHARE makes the check
    // final: regeneration's FOR UPDATE (and any status UPDATE) waits for our commit.
    const rows = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text AS status FROM "Slot" WHERE id = ${slot.id} FOR SHARE`;
    if (rows[0]?.status !== SlotStatus.AVAILABLE) throw slotNotAvailable();

    const overlap = await tx.appointment.findFirst({
      where: {
        patientId: input.patientId,
        status: { in: [AppointmentStatus.CONFIRMED, AppointmentStatus.CHECKED_IN] },
        slot: { startAt: { lt: slot.endAt }, endAt: { gt: slot.startAt } },
      },
      select: { id: true },
    });
    if (overlap) {
      throw new AppException(
        ErrorCode.APPOINTMENT_OVERLAP,
        HttpStatus.CONFLICT,
        'Bạn đã có lịch khám khác trùng giờ',
      );
    }

    // Layer 2: the partial unique index rejects a second live appointment on this slot.
    await tx.appointment.create({
      data: {
        id: input.appointmentId,
        code: generateAppointmentCode(),
        patientId: input.patientId,
        doctorId: slot.doctorId,
        slotId: slot.id,
        status: AppointmentStatus.PENDING_PAYMENT,
        reason: input.reason,
        priceAtBooking: slot.fee,
        holdExpiresAt: input.holdExpiresAt,
      },
    });

    const toRef = (a: (typeof candidates)[number]): HoldRef => ({
      appointmentId: a.id,
      userId: a.patient.userId,
      slot: a.slot,
    });
    return {
      replaced: mine.filter((a) => replacedIds.includes(a.id)).map(toRef),
      stale: others.filter((a) => staleIds.includes(a.id)).map(toRef),
    };
  }

  /** Conditional PENDING_PAYMENT -> `to` for the given ids; returns the ids that transitioned. */
  private async transitionPending(
    tx: Tx,
    ids: string[],
    to: typeof AppointmentStatus.CANCELLED | typeof AppointmentStatus.EXPIRED,
    input: HoldTxInput,
  ): Promise<string[]> {
    if (ids.length === 0) return [];
    const cancelled = to === AppointmentStatus.CANCELLED;
    const rows = await tx.appointment.updateManyAndReturn({
      where: { id: { in: ids }, status: AppointmentStatus.PENDING_PAYMENT },
      data: cancelled
        ? { status: to, cancelledAt: input.now, cancelledById: input.userId }
        : { status: to },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }
}

function slotAlreadyHeld(): AppException {
  return new AppException(
    ErrorCode.SLOT_ALREADY_HELD,
    HttpStatus.CONFLICT,
    'Khung giờ đang được người khác giữ',
  );
}

function slotNotAvailable(): AppException {
  return new AppException(
    ErrorCode.SLOT_NOT_AVAILABLE,
    HttpStatus.CONFLICT,
    'Khung giờ không còn trống',
  );
}
