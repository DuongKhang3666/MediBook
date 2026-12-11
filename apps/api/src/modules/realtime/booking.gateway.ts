import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import {
  bookingRoom,
  bookingSubscribeSchema,
  ErrorCode,
  MAX_BOOKING_ROOMS_PER_SOCKET,
  SocketEvent,
  SocketNamespace,
} from '@medibook/shared';
import { type Socket } from 'socket.io';

export type SocketAck = { ok: true } | { ok: false; error: ErrorCode };

/**
 * `/booking` (SYSTEM_DESIGN 7.1): anyone, signed in or not, may watch a doctor's day.
 * Clients subscribe before fetching the day's slots so no event falls between fetch and join.
 * Handlers never throw (the global HTTP exception filter does not understand sockets): every
 * outcome is an ack.
 */
@WebSocketGateway({ namespace: SocketNamespace.BOOKING, transports: ['websocket'] })
export class BookingGateway {
  @SubscribeMessage(SocketEvent.BOOKING_SUBSCRIBE)
  async subscribe(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: unknown,
  ): Promise<SocketAck> {
    const parsed = bookingSubscribeSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: ErrorCode.VALIDATION_FAILED };
    const room = bookingRoom(parsed.data.doctorId, parsed.data.date);
    if (socket.rooms.has(room)) return { ok: true };
    if (bookingRoomsOf(socket).length >= MAX_BOOKING_ROOMS_PER_SOCKET) {
      return { ok: false, error: ErrorCode.TOO_MANY_REQUESTS };
    }
    await socket.join(room);
    return { ok: true };
  }

  @SubscribeMessage(SocketEvent.BOOKING_UNSUBSCRIBE)
  async unsubscribe(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: unknown,
  ): Promise<SocketAck> {
    const parsed = bookingSubscribeSchema.safeParse(body);
    if (!parsed.success) return { ok: false, error: ErrorCode.VALIDATION_FAILED };
    await socket.leave(bookingRoom(parsed.data.doctorId, parsed.data.date));
    return { ok: true };
  }
}

/** Rooms other than the socket's own id room. */
function bookingRoomsOf(socket: Socket): string[] {
  return [...socket.rooms].filter((r) => r !== socket.id);
}
