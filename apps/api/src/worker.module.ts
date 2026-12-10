import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { RedisModule } from './infra/redis/redis.module';

/** BullMQ processors are registered here from Phase 2 onwards. */
@Module({
  imports: [AppConfigModule, PrismaModule, RedisModule],
})
export class WorkerModule {}
