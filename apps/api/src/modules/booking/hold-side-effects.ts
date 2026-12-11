import { Inject, Injectable, Logger } from '@nestjs/common';
import { type AppointmentStatus } from '@medibook/shared';
import type Redis from 'ioredis';
import { REDIS } from '../../infra/redis/redis.module';
import { RealtimeEmitter, type SlotRoomRef } from '../realtime/realtime-emitter';
import { patientHoldValue, releaseHoldIfOwner, slotHoldKey } from '../slots/slot-hold';
import { patientHoldKey } from './booking-ids';
import { BookingJobs } from './booking-jobs';

export interface HoldRef {
  appointmentId: string;
  /** Patient's User.id (part of the slot hold value). */
  userId: string;
  slot: SlotRoomRef;
}

/**
 * Post-commit side effects shared by hold, release, expiry and confirmation
 * (SYSTEM_DESIGN 6.4 step 7, 6.5, 6.6). Run only after the transaction committed; none of them
 * throws, because the DB is already the source of truth and every step is retried or
 * self-healing (Redis keys expire, jobs re-read the appointment, clients refetch).
 */
@Injectable()
export class HoldSideEffects {
  private readonly logger = new Logger(HoldSideEffects.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly jobs: BookingJobs,
    private readonly emitter: RealtimeEmitter,
  ) {}

  /** A new hold committed. `ttlMs` covers HOLD_TTL + GRACE. */
  async afterHeld(hold: HoldRef, holdExpiresAt: Date, ttlMs: number): Promise<void> {
    // Always scheduled (idempotent jobId): it is what eventually ends an unpaid hold.
    try {
      await this.jobs.scheduleExpireHold(hold.appointmentId, ttlMs);
    } catch (err) {
      // The slot frees itself when the Redis key expires and the next hold on it expires this
      // appointment, but the appointment row stays PENDING_PAYMENT until then.
      // TODO(phase-4): reconcile-payments sweeps PENDING_PAYMENT holds past holdExpiresAt + GRACE.
      this.logger.error(
        `Failed to schedule expire-hold for appointment ${hold.appointmentId}`,
        err as Error,
      );
    }
    // A parallel request of the same patient may already have replaced this hold (and announced
    // the slot as released); do not resurrect it in clients or in the patient key.
    const current = await this.step('read slot key', () =>
      this.redis.get(slotHoldKey(hold.slot.id)),
    );
    if (current !== patientHoldValue(hold.appointmentId, hold.userId)) return;
    await this.step('set patient hold key', () =>
      this.redis.set(patientHoldKey(hold.userId), hold.appointmentId, 'PX', ttlMs),
    );
    this.emitter.slotHeld(hold.slot, holdExpiresAt);
  }

  /**
   * The hold ended without a booking (cancelled, replaced or expired). Deletes only keys that
   * still carry this hold's value, then announces the slot as free unless someone else already
   * holds it (a newer hold must not be shown as released).
   */
  async afterReleased(hold: HoldRef, status: AppointmentStatus): Promise<void> {
    await this.releaseKeys(hold);
    await this.jobs.cancelExpireHold(hold.appointmentId);
    const heldByOther = await this.step('check slot key', () =>
      this.redis.exists(slotHoldKey(hold.slot.id)),
    );
    if (heldByOther === 0) this.emitter.slotReleased(hold.slot);
    this.emitter.appointmentUpdated(hold.userId, { appointmentId: hold.appointmentId, status });
  }

  /**
   * A hold attempt rolled back after we had taken (and have now deleted) the slot key. While
   * our key existed another holder's release skipped `slot:released`, so announce the slot
   * unless someone holds it now.
   */
  async afterAbortedHold(slot: SlotRoomRef): Promise<void> {
    const heldByOther = await this.step('check slot key', () =>
      this.redis.exists(slotHoldKey(slot.id)),
    );
    if (heldByOther === 0) this.emitter.slotReleased(slot);
  }

  /** The hold turned into a booking: drop its keys and its expiry job. */
  async afterBooked(hold: HoldRef): Promise<void> {
    await this.releaseKeys(hold);
    await this.jobs.cancelExpireHold(hold.appointmentId);
    this.emitter.slotBooked(hold.slot);
  }

  /** Compare-and-delete of the slot key and the patient key (never a blind DEL). */
  async releaseKeys(hold: HoldRef): Promise<void> {
    await this.step('release slot hold key', () =>
      releaseHoldIfOwner(
        this.redis,
        slotHoldKey(hold.slot.id),
        patientHoldValue(hold.appointmentId, hold.userId),
      ),
    );
    await this.step('release patient hold key', () =>
      releaseHoldIfOwner(this.redis, patientHoldKey(hold.userId), hold.appointmentId),
    );
  }

  private async step<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (err) {
      this.logger.warn(`Post-commit step "${name}" failed: ${(err as Error).message}`);
      return undefined;
    }
  }
}
