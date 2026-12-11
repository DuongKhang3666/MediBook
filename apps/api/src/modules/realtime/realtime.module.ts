import { Global, Module } from '@nestjs/common';
import { BookingGateway } from './booking.gateway';
import { NotificationsGateway } from './notifications.gateway';
import { RealtimeEmitter } from './realtime-emitter';

/** Event publishing, available in both the API and the worker. */
@Global()
@Module({ providers: [RealtimeEmitter], exports: [RealtimeEmitter] })
export class RealtimeEmitterModule {}

/** Socket.IO gateways: API process only (the worker has no HTTP server). */
@Module({ providers: [BookingGateway, NotificationsGateway] })
export class RealtimeGatewaysModule {}
