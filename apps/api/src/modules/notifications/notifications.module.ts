import { Module } from '@nestjs/common';
import { AdminAlertsService } from './admin-alerts.service';
import { EmailQueueService } from './email-queue.service';
import { NotificationEventsProducer } from './notification-events';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

/**
 * Producers and the REST API, used by request handlers. Processors live in
 * NotificationsWorkerModule. Other modules report facts through NotificationEventsProducer.
 */
@Module({
  controllers: [NotificationsController],
  providers: [
    AdminAlertsService,
    EmailQueueService,
    NotificationsService,
    NotificationEventsProducer,
  ],
  exports: [
    AdminAlertsService,
    EmailQueueService,
    NotificationsService,
    NotificationEventsProducer,
  ],
})
export class NotificationsModule {}
