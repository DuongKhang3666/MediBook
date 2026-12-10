import { Module } from '@nestjs/common';
import { MailModule } from '../../infra/mail/mail.module';
import { NotificationProcessor } from './notification.processor';

/** Registered in the worker process, or in the API when RUN_WORKER_IN_API=true. */
@Module({
  imports: [MailModule],
  providers: [NotificationProcessor],
})
export class NotificationsWorkerModule {}
