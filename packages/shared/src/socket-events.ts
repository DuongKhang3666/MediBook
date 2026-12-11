import type { Notification } from './schemas/notifications';
import { z } from 'zod';
import { type AppointmentStatus, type PaymentStatus } from './enums';
import { clinicDateSchema } from './schemas/common';

/** Socket.IO contracts (SYSTEM_DESIGN 7.1). Slot events never carry patient data. */
export const SocketNamespace = {
  BOOKING: '/booking',
  NOTIFICATIONS: '/notifications',
} as const;
export type SocketNamespace = (typeof SocketNamespace)[keyof typeof SocketNamespace];

export const SocketEvent = {
  // client -> server, /booking
  BOOKING_SUBSCRIBE: 'booking:subscribe',
  BOOKING_UNSUBSCRIBE: 'booking:unsubscribe',
  // server -> client, /booking, room doctor:{doctorId}:{date}
  SLOT_HELD: 'slot:held',
  SLOT_RELEASED: 'slot:released',
  SLOT_BOOKED: 'slot:booked',
  SLOT_BLOCKED: 'slot:blocked',
  /** Slots of the day were created/deleted (schedule change): refetch the day's grid. */
  SLOTS_CHANGED: 'slots:changed',
  // server -> client, /notifications
  NOTIFICATION_NEW: 'notification:new',
  APPOINTMENT_UPDATED: 'appointment:updated',
  PAYMENT_UPDATED: 'payment:updated',
  APPOINTMENT_NEW: 'appointment:new',
  APPOINTMENT_CANCELLED: 'appointment:cancelled',
} as const;
export type SocketEvent = (typeof SocketEvent)[keyof typeof SocketEvent];

/** Max booking rooms one socket may join at a time. */
export const MAX_BOOKING_ROOMS_PER_SOCKET = 7;

export const bookingSubscribeSchema = z.object({
  doctorId: z.string().min(1).max(40),
  date: clinicDateSchema,
});
export type BookingSubscribePayload = z.infer<typeof bookingSubscribeSchema>;

export function bookingRoom(doctorId: string, date: string): string {
  return `doctor:${doctorId}:${date}`;
}

export interface SlotHeldPayload {
  slotId: string;
  holdExpiresAt: string;
}
export interface SlotReleasedPayload {
  slotId: string;
}
export interface SlotBookedPayload {
  slotId: string;
}
export interface SlotBlockedPayload {
  slotIds: string[];
}
export interface SlotsChangedPayload {
  doctorId: string;
  date: string;
}
export interface AppointmentUpdatedPayload {
  appointmentId: string;
  status: AppointmentStatus;
}
/** `notification:new` carries the full notification (already persisted). */
export type NotificationNewPayload = Notification;
export interface PaymentUpdatedPayload {
  appointmentId: string;
  paymentId: string;
  status: PaymentStatus;
}
export interface DoctorAppointmentPayload {
  appointmentId: string;
  startAt: string;
}
