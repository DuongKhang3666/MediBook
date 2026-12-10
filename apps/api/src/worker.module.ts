import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { QueueModule } from './infra/queue/queue.module';
import { RedisModule } from './infra/redis/redis.module';
import { NotificationsWorkerModule } from './modules/notifications/notifications-worker.module';

/** BullMQ processors. Booking processors are added from Phase 2 onwards. */
@Module({
  imports: [AppConfigModule, PrismaModule, RedisModule, QueueModule, NotificationsWorkerModule],
})
export class WorkerModule {}
