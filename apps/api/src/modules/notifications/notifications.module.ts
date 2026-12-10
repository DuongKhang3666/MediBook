import { Module } from '@nestjs/common';
import { EmailQueueService } from './email-queue.service';

/** Producers used by request handlers. Processors live in NotificationsWorkerModule. */
@Module({
  providers: [EmailQueueService],
  exports: [EmailQueueService],
})
export class NotificationsModule {}
