import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { DEFAULT_JOB_OPTIONS, QueueName } from './queue.constants';
import { redisOptionsFromUrl } from './redis-connection';

const queues = [
  BullModule.registerQueue({ name: QueueName.NOTIFICATION }),
  BullModule.registerQueue({ name: QueueName.BOOKING }),
  BullModule.registerQueue({ name: QueueName.PAYMENT }),
];

/** BullMQ root connection + queue registrations, shared by the API and the worker. */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        connection: redisOptionsFromUrl(config.get('REDIS_URL')),
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      }),
    }),
    ...queues,
  ],
  exports: queues,
})
export class QueueModule {}
