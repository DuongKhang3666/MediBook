import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { LoggingModule } from './infra/logging/logging.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { QueueModule } from './infra/queue/queue.module';
import { RedisModule } from './infra/redis/redis.module';
import { NotificationsWorkerModule } from './modules/notifications/notifications-worker.module';
import { PaymentsWorkerModule } from './modules/payments/payments-worker.module';
import { RealtimeEmitterModule } from './modules/realtime/realtime.module';
import { SlotsWorkerModule } from './modules/slots/slots-worker.module';

/** BullMQ processors. */
@Module({
  imports: [
    AppConfigModule,
    LoggingModule,
    PrismaModule,
    RedisModule,
    QueueModule,
    // Workers emit Socket.IO events through Redis (expire-hold -> slot:released).
    RealtimeEmitterModule,
    NotificationsWorkerModule,
    SlotsWorkerModule,
    PaymentsWorkerModule,
  ],
})
export class WorkerModule {}
