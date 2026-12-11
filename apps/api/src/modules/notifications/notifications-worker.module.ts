import { Module } from '@nestjs/common';
import { MailModule } from '../../infra/mail/mail.module';
import { AppointmentNotificationsHandler } from './appointment-notifications.handler';
import { EmailQueueService } from './email-queue.service';
import { NotificationProcessor } from './notification.processor';
import { NotificationsService } from './notifications.service';

/** Registered in the worker process, or in the API when RUN_WORKER_IN_API=true. */
@Module({
  imports: [MailModule],
  providers: [
    NotificationProcessor,
    AppointmentNotificationsHandler,
    NotificationsService,
    EmailQueueService,
  ],
})
export class NotificationsWorkerModule {}
