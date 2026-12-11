import { Inject } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayInit,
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
import { type Namespace, type Socket } from 'socket.io';
import {
  SOCKET_RATE_LIMITS,
  SocketConnectionLimiter,
  SocketEventThrottle,
  type SocketRateLimits,
} from './socket-rate-limit';

export type SocketAck = { ok: true } | { ok: false; error: ErrorCode };

/**
 * `/booking` (SYSTEM_DESIGN 7.1): anyone, signed in or not, may watch a doctor's day.
 * Clients subscribe before fetching the day's slots so no event falls between fetch and join.
 * Handlers never throw (the global HTTP exception filter does not understand sockets): every
 * outcome is an ack.
 *
 * Rate limits (SYSTEM_DESIGN 14): new connections per IP (SocketConnectionLimiter, Redis) and
 * subscribe/unsubscribe per socket (in memory). An event over the limit is ignored and acked
 * `TOO_MANY_REQUESTS`; the socket stays connected and keeps receiving slot events.
 */
@WebSocketGateway({ namespace: SocketNamespace.BOOKING, transports: ['websocket'] })
export class BookingGateway implements OnGatewayInit<Namespace> {
  private readonly roomEvents: SocketEventThrottle;

  constructor(
    private readonly connectionLimiter: SocketConnectionLimiter,
    @Inject(SOCKET_RATE_LIMITS) limits: SocketRateLimits,
  ) {
    this.roomEvents = new SocketEventThrottle(limits.roomEventsPerSocketPerMinute);
  }

  afterInit(nsp: Namespace): void {
    nsp.use(this.connectionLimiter.middleware(nsp.name));
  }

  @SubscribeMessage(SocketEvent.BOOKING_SUBSCRIBE)
  async subscribe(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: unknown,
  ): Promise<SocketAck> {
    // Counted before validation: malformed spam spends the same budget.
    if (!this.roomEvents.tryConsume(socket)) {
      return { ok: false, error: ErrorCode.TOO_MANY_REQUESTS };
    }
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
    if (!this.roomEvents.tryConsume(socket)) {
      return { ok: false, error: ErrorCode.TOO_MANY_REQUESTS };
    }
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
