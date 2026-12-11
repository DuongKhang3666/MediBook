import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { QueueModule } from './infra/queue/queue.module';
import { RedisModule } from './infra/redis/redis.module';
import { NotificationsWorkerModule } from './modules/notifications/notifications-worker.module';
import { SlotsWorkerModule } from './modules/slots/slots-worker.module';

/** BullMQ processors. */
@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    RedisModule,
    QueueModule,
    NotificationsWorkerModule,
    SlotsWorkerModule,
  ],
})
export class WorkerModule {}
