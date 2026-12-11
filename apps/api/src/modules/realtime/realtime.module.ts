import { Global, Module } from '@nestjs/common';
import { BookingGateway } from './booking.gateway';
import { NotificationsGateway } from './notifications.gateway';
import { RealtimeEmitter } from './realtime-emitter';
import {
  DEFAULT_SOCKET_RATE_LIMITS,
  SOCKET_RATE_LIMITS,
  SocketConnectionLimiter,
} from './socket-rate-limit';

/** Event publishing, available in both the API and the worker. */
@Global()
@Module({ providers: [RealtimeEmitter], exports: [RealtimeEmitter] })
export class RealtimeEmitterModule {}

/** Socket.IO gateways: API process only (the worker has no HTTP server). */
@Module({
  providers: [
    BookingGateway,
    NotificationsGateway,
    SocketConnectionLimiter,
    { provide: SOCKET_RATE_LIMITS, useValue: DEFAULT_SOCKET_RATE_LIMITS },
  ],
})
export class RealtimeGatewaysModule {}
