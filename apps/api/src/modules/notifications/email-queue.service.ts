import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { type EmailTemplate, type EmailTemplateProps } from '@medibook/emails';
import { Queue } from 'bullmq';
import { type MailAttachment } from '../../infra/mail/mail-sender';
import { jobId, NotificationJob, QueueName } from '../../infra/queue/queue.constants';

export interface SendEmailJobData<T extends EmailTemplate = EmailTemplate> {
  template: T;
  to: string;
  props: EmailTemplateProps[T];
  attachments?: MailAttachment[];
}

/**
 * Producer for `notification/send-email` (SYSTEM_DESIGN 9.1). Emails are never sent inside
 * the request: callers enqueue after their DB transaction committed.
 */
@Injectable()
export class EmailQueueService {
  constructor(@InjectQueue(QueueName.NOTIFICATION) private readonly queue: Queue) {}

  /** `entityId` makes the job idempotent: `email:{template}:{entityId}`. */
  async enqueue<T extends EmailTemplate>(
    data: SendEmailJobData<T>,
    entityId: string,
  ): Promise<void> {
    await this.queue.add(NotificationJob.SEND_EMAIL, data, {
      jobId: jobId('email', data.template, entityId),
      // Job data carries one-time links: do not keep it around longer than needed.
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    });
  }
}
