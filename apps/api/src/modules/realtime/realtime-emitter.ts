import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AppointmentUpdatedPayload,
  bookingRoom,
  type DoctorAppointmentPayload,
  type NotificationNewPayload,
  type PaymentUpdatedPayload,
  type SlotBookedPayload,
  type SlotHeldPayload,
  type SlotReleasedPayload,
  type SlotsChangedPayload,
  SocketEvent,
  SocketNamespace,
} from '@medibook/shared';
import { Emitter } from '@socket.io/redis-emitter';
import type Redis from 'ioredis';
import { AppConfigService } from '../../config/app-config.service';
import { REDIS } from '../../infra/redis/redis.module';
import { clinicDateOf } from '../slots/slot-computation';
import { doctorRoom, userRoom } from './rooms';

/** The slot fields needed to address its booking room. */
export interface SlotRoomRef {
  id: string;
  /** DoctorProfile.id */
  doctorId: string;
  startAt: Date;
}

/**
 * Publishes Socket.IO events through Redis (`@socket.io/redis-emitter`), so the API and the
 * worker emit the same way; API instances relay them to their sockets through
 * `@socket.io/redis-adapter` (SYSTEM_DESIGN 7.3).
 *
 * Call only after the DB transaction committed. Emitting is best effort: it never throws, since
 * clients resynchronise by refetching on reconnect and on errors.
 * Slot events never carry patient data (SYSTEM_DESIGN 7.1).
 */
@Injectable()
export class RealtimeEmitter {
  private readonly logger = new Logger(RealtimeEmitter.name);
  private readonly booking: Emitter;
  private readonly notifications: Emitter;

  constructor(
    @Inject(REDIS) redis: Redis,
    private readonly config: AppConfigService,
  ) {
    // The emitter ignores the promise returned by publish(); catch it here so a Redis outage
    // logs instead of surfacing as an unhandled rejection.
    const client = {
      publish: (channel: string, message: string | Buffer): Promise<number | void> =>
        redis.publish(channel, message).catch((err: unknown) => {
          this.logger.warn(`Socket.IO publish failed: ${(err as Error).message}`);
        }),
    };
    const root = new Emitter(client);
    this.booking = root.of(SocketNamespace.BOOKING);
    this.notifications = root.of(SocketNamespace.NOTIFICATIONS);
  }

  /** Clinic-local day of a slot, i.e. the date part of its booking room. */
  clinicDate(startAt: Date): string {
    return clinicDateOf(startAt, this.config.get('CLINIC_TIMEZONE'));
  }

  slotHeld(slot: SlotRoomRef, holdExpiresAt: Date): void {
    const payload: SlotHeldPayload = {
      slotId: slot.id,
      holdExpiresAt: holdExpiresAt.toISOString(),
    };
    this.toSlotRoom(slot, SocketEvent.SLOT_HELD, payload);
  }

  slotReleased(slot: SlotRoomRef): void {
    const payload: SlotReleasedPayload = { slotId: slot.id };
    this.toSlotRoom(slot, SocketEvent.SLOT_RELEASED, payload);
  }

  slotBooked(slot: SlotRoomRef): void {
    const payload: SlotBookedPayload = { slotId: slot.id };
    this.toSlotRoom(slot, SocketEvent.SLOT_BOOKED, payload);
  }

  /** Slots of these clinic days were created, deleted, blocked or unblocked. */
  slotsChanged(doctorId: string, dates: Iterable<string>): void {
    for (const date of new Set(dates)) {
      const payload: SlotsChangedPayload = { doctorId, date };
      this.safeEmit(this.booking, bookingRoom(doctorId, date), SocketEvent.SLOTS_CHANGED, payload);
    }
  }

  /** To the patient (User.id). */
  appointmentUpdated(userId: string, payload: AppointmentUpdatedPayload): void {
    this.safeEmit(this.notifications, userRoom(userId), SocketEvent.APPOINTMENT_UPDATED, payload);
  }

  /** To the patient (User.id), after a payment status change committed (payments module). */
  /** A persisted in-app notification (Phase 5). */
  notificationNew(userId: string, payload: NotificationNewPayload): void {
    this.safeEmit(this.notifications, userRoom(userId), SocketEvent.NOTIFICATION_NEW, payload);
  }

  paymentUpdated(userId: string, payload: PaymentUpdatedPayload): void {
    this.safeEmit(this.notifications, userRoom(userId), SocketEvent.PAYMENT_UPDATED, payload);
  }

  /** To the doctor (DoctorProfile.id). */
  doctorAppointmentNew(doctorId: string, payload: DoctorAppointmentPayload): void {
    this.safeEmit(this.notifications, doctorRoom(doctorId), SocketEvent.APPOINTMENT_NEW, payload);
  }

  private toSlotRoom(slot: SlotRoomRef, event: SocketEvent, payload: object): void {
    const room = bookingRoom(slot.doctorId, this.clinicDate(slot.startAt));
    this.safeEmit(this.booking, room, event, payload);
  }

  private safeEmit(emitter: Emitter, room: string, event: SocketEvent, payload: object): void {
    try {
      emitter.to(room).emit(event, payload);
    } catch (err) {
      this.logger.warn(`Failed to emit ${event} to ${room}: ${(err as Error).message}`);
    }
  }
}
