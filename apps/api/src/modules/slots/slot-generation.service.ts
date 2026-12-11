import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, SlotStatus } from '@prisma/client';
import type Redis from 'ioredis';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { REDIS } from '../../infra/redis/redis.module';
import { RealtimeEmitter } from '../realtime/realtime-emitter';
import { Clock } from './clock';
import { clinicDateOf, computeSlots, type TimeRange } from './slot-computation';
import { regenLockValue, releaseHoldIfOwner, slotHoldKey } from './slot-hold';
import {
  deletionCandidates,
  type ExistingSlot,
  planCreateOnly,
  planFullReconcile,
} from './slot-reconcile';
import { bookingWindow } from './slot-view';

/**
 * How long regeneration keeps a free slot's hold key. Longer than the transaction timeout, so the
 * key cannot expire before the delete commits.
 */
const REGEN_LOCK_TTL_MS = 60_000;
/** Interactive transaction budget (a doctor has at most a few hundred future slots). */
const TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

export interface GenerateResult {
  doctorId: string;
  created: number;
}

export interface RegenerateResult {
  doctorId: string;
  created: number;
  deleted: number;
  blocked: number;
  unblocked: number;
  /** Free slots kept because a patient held them during regeneration. */
  heldSkipped: number;
  /** BOOKED slots outside the new schedule (need cancel + refund, Phase 3/4). */
  bookedConflicts: string[];
}

type Tx = Prisma.TransactionClient;

/**
 * Slot generation (SYSTEM_DESIGN 6.1). Every per-doctor run happens in one transaction holding a
 * per-doctor advisory lock, so `generate-slots` and `regenerate-doctor-slots` for the same doctor
 * (on any number of workers) are serialized and always read the latest schedule.
 */
@Injectable()
export class SlotGenerationService {
  private readonly logger = new Logger(SlotGenerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly emitter: RealtimeEmitter,
  ) {}

  /** `generate-slots`: extend every bookable doctor's slots to today + BOOKING_OPEN_DAYS. */
  /**
   * Daily `generate-slots`: full reconcile for every active doctor, not just create-missing.
   * This also repairs any doctor whose `regenerate-doctor-slots` job was never enqueued (the
   * request that changed the schedule commits before enqueueing), so drift lasts at most a day.
   */
  async generateForAllDoctors(): Promise<RegenerateResult[]> {
    const doctors = await this.prisma.doctorProfile.findMany({
      where: { user: { isActive: true } },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const results: RegenerateResult[] = [];
    const failed: string[] = [];
    for (const { id } of doctors) {
      try {
        results.push(await this.regenerateDoctor(id));
      } catch (err) {
        failed.push(id);
        this.logger.error(`generate-slots failed for doctor ${id}`, err as Error);
      }
    }
    const created = results.reduce((n, r) => n + r.created, 0);
    const deleted = results.reduce((n, r) => n + r.deleted, 0);
    this.logger.log(
      `generate-slots: ${doctors.length} doctors, ${created} slots created, ${deleted} deleted`,
    );
    // Throw so BullMQ retries; the run is idempotent, reconciled doctors simply change nothing.
    if (failed.length > 0) throw new Error(`generate-slots failed for ${failed.join(', ')}`);
    return results;
  }

  /** Create-only: adds missing slots, never deletes or changes existing ones. */
  async generateForDoctor(doctorId: string): Promise<GenerateResult> {
    const { result, changed } = await this.prisma.$transaction(async (tx) => {
      await lockDoctor(tx, doctorId);
      const now = this.clock.now();
      const state = await this.loadSchedule(tx, doctorId, now);
      if (!state || !state.bookable) return { result: { doctorId, created: 0 }, changed: [] };
      const existing = await loadExisting(tx, doctorId, now);
      const toCreate = planCreateOnly(existing, state.computed, now);
      const created = await createSlots(tx, doctorId, toCreate);
      return { result: { doctorId, created }, changed: created > 0 ? toCreate : [] };
    }, TX_OPTIONS);
    this.emitSlotsChanged(doctorId, changed);
    return result;
  }

  /**
   * `regenerate-doctor-slots`: reconcile the doctor's future slots with the current weekly
   * schedule, exceptions, slotDurationMin and isAcceptingBookings.
   *
   * Race safety (a slot held between our check and our delete must survive):
   * 1. Advisory lock per doctor, then `SELECT ... FOR UPDATE` on all of the doctor's future slots:
   *    a concurrent hold transaction inserting an Appointment (FK takes KEY SHARE on the slot)
   *    or a confirm (UPDATE) waits for us, so appointment presence/status cannot change under us.
   * 2. Holds start in Redis before any DB write, so for each slot we want to delete we take its
   *    hold key ourselves with `SET NX PX` (`regen:{token}`). If that fails a patient holds it and
   *    the slot is kept; if it succeeds no patient can hold it until we commit.
   * 3. Delete conditionally (`status != BOOKED AND no appointments`); FK RESTRICT is the backstop.
   * 4. Keys of deleted slots are left to expire (REGEN_LOCK_TTL_MS): a patient who read the slot
   *    just before the delete gets SLOT_ALREADY_HELD instead of holding a slot that no longer
   *    exists. Keys of slots that survived (or of a rolled-back run) are released right away
   *    with compare-and-delete.
   */
  async regenerateDoctor(doctorId: string): Promise<RegenerateResult> {
    const lockValue = regenLockValue(randomUUID());
    const lockedKeys: string[] = [];
    /** Hold keys we keep until they expire: set only once the transaction has committed. */
    let keepKeys = new Set<string>();
    try {
      const { result, deletedIds, changed } = await this.prisma.$transaction(async (tx) => {
        await lockDoctor(tx, doctorId);
        const now = this.clock.now();
        const state = await this.loadSchedule(tx, doctorId, now);
        const empty: RegenerateResult = {
          doctorId,
          created: 0,
          deleted: 0,
          blocked: 0,
          unblocked: 0,
          heldSkipped: 0,
          bookedConflicts: [],
        };
        // Doctor gone: slots cascaded, nobody can watch their days any more.
        if (!state) return { result: empty, deletedIds: [], changed: [] };

        await tx.$queryRaw`
          SELECT id FROM "Slot"
          WHERE "doctorId" = ${doctorId} AND "endAt" > ${now}
          ORDER BY id FOR UPDATE`;
        const existing = await loadExisting(tx, doctorId, now);
        const computed = state.bookable ? state.computed : [];

        const candidates = deletionCandidates(existing, computed, now);
        const lockable = await this.lockHoldKeys(candidates, lockValue, lockedKeys);
        const deleted =
          lockable.length === 0
            ? 0
            : (
                await tx.slot.deleteMany({
                  where: {
                    id: { in: lockable },
                    status: { in: [SlotStatus.AVAILABLE, SlotStatus.BLOCKED] },
                    appointments: { none: {} },
                  },
                })
              ).count;
        const outcome = { ...empty, deleted, heldSkipped: candidates.length - lockable.length };
        const survivors = await loadExisting(tx, doctorId, now);
        const surviving = new Set(survivors.map((s) => s.id));
        const deletedIds = lockable.filter((id) => !surviving.has(id));
        const startOf = new Map(existing.map((s) => [s.id, s]));
        /** Slots whose day must be refetched by clients (SYSTEM_DESIGN 6.1). */
        const changed: TimeRange[] = deletedIds.flatMap((id) => startOf.get(id) ?? []);

        // Not accepting bookings: only free future slots are removed (holds may still finish).
        if (!state.bookable) return { result: outcome, deletedIds, changed };

        const plan = planFullReconcile(survivors, computed, now);
        const blocked = await setStatus(tx, plan.block, SlotStatus.AVAILABLE, SlotStatus.BLOCKED);
        const unblocked = await setStatus(
          tx,
          plan.unblock,
          SlotStatus.BLOCKED,
          SlotStatus.AVAILABLE,
        );
        const created = await createSlots(tx, doctorId, plan.create);
        for (const id of [...plan.block, ...plan.unblock]) {
          const slot = startOf.get(id);
          if (slot) changed.push(slot);
        }
        if (created > 0) changed.push(...plan.create);
        return {
          result: {
            ...outcome,
            created,
            blocked,
            unblocked,
            bookedConflicts: plan.bookedConflicts,
          },
          deletedIds,
          changed,
        };
      }, TX_OPTIONS);
      keepKeys = new Set(deletedIds.map(slotHoldKey));

      if (result.bookedConflicts.length > 0) {
        // Those covered by a day off are cancelled with a full refund right after this run
        // (BookingQueueProcessor -> AppointmentCancellationService.cancelDayOffConflicts).
        // Others (weekly template or slot duration changed) stay booked: the visit was paid
        // under the old schedule, so only a person may cancel it.
        this.logger.warn(
          `Doctor ${doctorId}: ${result.bookedConflicts.length} booked slot(s) outside the new ` +
            `schedule kept: ${result.bookedConflicts.join(', ')}`,
        );
      }
      this.emitSlotsChanged(doctorId, changed);
      this.logger.log(
        `regenerate ${doctorId}: +${result.created} -${result.deleted} blocked=${result.blocked} ` +
          `unblocked=${result.unblocked} heldSkipped=${result.heldSkipped}`,
      );
      return result;
    } finally {
      await this.releaseHoldKeys(
        lockedKeys.filter((k) => !keepKeys.has(k)),
        lockValue,
      );
    }
  }

  /**
   * What a future BOOKED slot becomes when its appointment is cancelled, decided inside the
   * caller's transaction (before it updates the slot). AVAILABLE only if regeneration would keep
   * it bookable right now: the doctor takes bookings, the slot matches the current schedule
   * exactly (so a day off or a changed weekly template blocks it) and no other live slot of the
   * doctor overlaps it. Anything else is BLOCKED; a later regeneration unblocks it if the
   * schedule returns.
   *
   * Takes the per-doctor generation lock so the schedule read cannot race a regeneration (whose
   * schedule change always commits before the regeneration runs). Lock order for the caller:
   * Payment -> Appointment -> doctor lock -> Slot; regeneration takes the doctor lock and then
   * Slot rows, never Payment or Appointment locks, so this cannot deadlock against it.
   */
  async freedSlotStatus(
    tx: Tx,
    slot: { id: string; doctorId: string; startAt: Date; endAt: Date },
  ): Promise<typeof SlotStatus.AVAILABLE | typeof SlotStatus.BLOCKED> {
    await lockDoctor(tx, slot.doctorId);
    const now = this.clock.now();
    if (slot.startAt <= now) return SlotStatus.BLOCKED;
    const state = await this.loadSchedule(tx, slot.doctorId, now);
    if (!state?.bookable) return SlotStatus.BLOCKED;
    const inSchedule = state.computed.some(
      (c) =>
        c.startAt.getTime() === slot.startAt.getTime() &&
        c.endAt.getTime() === slot.endAt.getTime(),
    );
    if (!inSchedule) return SlotStatus.BLOCKED;
    const clash = await tx.slot.findFirst({
      where: {
        doctorId: slot.doctorId,
        id: { not: slot.id },
        status: { not: SlotStatus.BLOCKED },
        startAt: { lt: slot.endAt },
        endAt: { gt: slot.startAt },
      },
      select: { id: true },
    });
    return clash ? SlotStatus.BLOCKED : SlotStatus.AVAILABLE;
  }

  /** After commit: one `slots:changed` per affected clinic day (deduplicated). */
  private emitSlotsChanged(doctorId: string, slots: readonly TimeRange[]): void {
    if (slots.length === 0) return;
    const timeZone = this.config.get('CLINIC_TIMEZONE');
    this.emitter.slotsChanged(
      doctorId,
      slots.map((s) => clinicDateOf(s.startAt, timeZone)),
    );
  }

  /** SET NX each candidate's hold key; returns the slot ids we now own. */
  private async lockHoldKeys(
    slotIds: readonly string[],
    value: string,
    lockedKeys: string[],
  ): Promise<string[]> {
    if (slotIds.length === 0) return [];
    const pipeline = this.redis.pipeline();
    for (const id of slotIds) pipeline.set(slotHoldKey(id), value, 'PX', REGEN_LOCK_TTL_MS, 'NX');
    const replies = (await pipeline.exec()) ?? [];
    const owned: string[] = [];
    slotIds.forEach((id, i) => {
      const [err, reply] = replies[i] ?? [new Error('no reply'), null];
      if (!err && reply === 'OK') {
        owned.push(id);
        lockedKeys.push(slotHoldKey(id));
      }
    });
    return owned;
  }

  private async releaseHoldKeys(keys: readonly string[], value: string): Promise<void> {
    if (keys.length === 0) return;
    try {
      await Promise.all(keys.map((k) => releaseHoldIfOwner(this.redis, k, value)));
    } catch (err) {
      // The keys expire on their own after REGEN_LOCK_TTL_MS.
      this.logger.warn(`Failed to release regeneration locks: ${(err as Error).message}`);
    }
  }

  private async loadSchedule(
    tx: Tx,
    doctorId: string,
    now: Date,
  ): Promise<{ bookable: boolean; computed: TimeRange[] } | null> {
    const doctor = await tx.doctorProfile.findUnique({
      where: { id: doctorId },
      select: {
        slotDurationMin: true,
        isAcceptingBookings: true,
        user: { select: { isActive: true } },
        schedules: {
          where: { isActive: true },
          select: { dayOfWeek: true, startTime: true, endTime: true },
        },
      },
    });
    if (!doctor) return null;
    const bookable = doctor.isAcceptingBookings && doctor.user.isActive;
    if (!bookable) return { bookable, computed: [] };

    const timeZone = this.config.get('CLINIC_TIMEZONE');
    const window = bookingWindow(now, {
      timeZone,
      minLeadMinutes: this.config.get('BOOKING_MIN_LEAD_MINUTES'),
      openDays: this.config.get('BOOKING_OPEN_DAYS'),
    });
    const exceptions = await tx.scheduleException.findMany({
      where: {
        doctorId,
        date: { gte: dbDate(window.today), lte: dbDate(window.lastDay) },
      },
      select: { date: true, startTime: true, endTime: true },
    });
    const computed = computeSlots({
      shifts: doctor.schedules,
      exceptions: exceptions.map((e) => ({
        date: e.date.toISOString().slice(0, 10),
        startTime: e.startTime,
        endTime: e.endTime,
      })),
      slotDurationMin: doctor.slotDurationMin,
      fromDate: window.today,
      toDate: window.lastDay,
      timeZone,
    });
    return { bookable, computed };
  }
}

/** Serializes all slot generation for one doctor until the transaction ends. */
async function lockDoctor(tx: Tx, doctorId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`slots:${doctorId}`}, 0))`;
}

/** Slots that have not ended yet (already-started ones are needed for overlap checks). */
async function loadExisting(tx: Tx, doctorId: string, now: Date): Promise<ExistingSlot[]> {
  const rows = await tx.slot.findMany({
    where: { doctorId, endAt: { gt: now } },
    select: {
      id: true,
      startAt: true,
      endAt: true,
      status: true,
      _count: { select: { appointments: true } },
    },
    orderBy: { startAt: 'asc' },
  });
  return rows.map((r) => ({
    id: r.id,
    startAt: r.startAt,
    endAt: r.endAt,
    status: r.status,
    hasAppointments: r._count.appointments > 0,
  }));
}

async function createSlots(tx: Tx, doctorId: string, slots: readonly TimeRange[]): Promise<number> {
  if (slots.length === 0) return 0;
  const { count } = await tx.slot.createMany({
    data: slots.map((s) => ({ doctorId, startAt: s.startAt, endAt: s.endAt })),
    skipDuplicates: true,
  });
  return count;
}

/** Conditional status transition (never read-then-write). */
async function setStatus(
  tx: Tx,
  ids: readonly string[],
  from: SlotStatus,
  to: SlotStatus,
): Promise<number> {
  if (ids.length === 0) return 0;
  const { count } = await tx.slot.updateMany({
    where: { id: { in: [...ids] }, status: from },
    data: { status: to, version: { increment: 1 } },
  });
  return count;
}

/** `@db.Date` columns are compared as UTC midnight. */
function dbDate(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}
