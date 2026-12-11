import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { renderEmail } from '@medibook/emails';
import { type Job } from 'bullmq';
import { MailSender } from '../../infra/mail/mail-sender';
import { NotificationJob, QueueName } from '../../infra/queue/queue.constants';
import { AppointmentNotificationsHandler } from './appointment-notifications.handler';
import { type SendEmailJobData } from './email-queue.service';
import { EventRepairService } from './event-repair.service';
import { type DomainEventJobData, type ReminderJobData } from './notification-events';

/** Consumer of the `notification` queue; dispatches by job name. */
@Processor(QueueName.NOTIFICATION)
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly mail: MailSender,
    private readonly handler: AppointmentNotificationsHandler,
    private readonly repairs: EventRepairService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case NotificationJob.SEND_EMAIL:
        return this.sendEmail(job as Job<SendEmailJobData>);
      case NotificationJob.DOMAIN_EVENT:
        return this.handler.handle((job as Job<DomainEventJobData>).data);
      case NotificationJob.REMINDER:
        return this.handler.remind((job as Job<ReminderJobData>).data);
      case NotificationJob.REPAIR_EVENTS:
        await this.repairs.repair();
        return;
      default:
        this.logger.warn(`Unknown job "${job.name}" (${job.id ?? '-'})`);
    }
  }

  private async sendEmail(job: Job<SendEmailJobData>): Promise<void> {
    const { template, to, props, attachments } = job.data;
    const message = await renderEmail(template, props);
    await this.mail.send({ to, ...message, attachments });
    this.logger.log(`Sent ${template} email (job ${job.id ?? '-'})`);
  }
}
