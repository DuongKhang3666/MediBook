/**
 * Real BullMQ round trip: EmailQueueService -> Redis -> NotificationProcessor -> MailSender.
 * Also proves @medibook/emails renders under Jest (CommonJS).
 */
import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type Queue } from 'bullmq';
import { AppConfigModule } from '../src/config/config.module';
import { MailSender, type OutgoingMail } from '../src/infra/mail/mail-sender';
import { PrismaModule } from '../src/infra/prisma/prisma.module';
import { QueueModule } from '../src/infra/queue/queue.module';
import { RedisModule } from '../src/infra/redis/redis.module';
import { QueueName } from '../src/infra/queue/queue.constants';
import { EmailQueueService } from '../src/modules/notifications/email-queue.service';
import { NotificationsModule } from '../src/modules/notifications/notifications.module';
import { NotificationsWorkerModule } from '../src/modules/notifications/notifications-worker.module';
import { RealtimeEmitterModule } from '../src/modules/realtime/realtime.module';

class FakeMailSender extends MailSender {
  readonly sent: OutgoingMail[] = [];
  send(mail: OutgoingMail): Promise<void> {
    this.sent.push(mail);
    return Promise.resolve();
  }
}

describe('Notification queue (e2e)', () => {
  let app: INestApplicationContext;
  let mail: FakeMailSender;

  beforeAll(async () => {
    mail = new FakeMailSender();
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule,
        PrismaModule,
        RedisModule,
        RealtimeEmitterModule,
        QueueModule,
        NotificationsModule,
        NotificationsWorkerModule,
      ],
    })
      .overrideProvider(MailSender)
      .useValue(mail)
      .compile();
    app = await moduleRef.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('delivers a queued email once, even if enqueued twice with the same entity id', async () => {
    const queue = app.get<Queue>(getQueueToken(QueueName.NOTIFICATION));
    const entityId = `e2e${Date.now()}`;
    const data = {
      template: 'verify-email' as const,
      to: 'queue-test@e2e.medibook.test',
      props: {
        fullName: 'Hàng Đợi',
        verifyUrl: `http://localhost:3000/verify-email?token=${entityId}`,
        expiresInHours: 24,
      },
    };
    const emails = app.get(EmailQueueService);
    await emails.enqueue(data, entityId);
    await emails.enqueue(data, entityId);

    // Other jobs (e.g. retries left in the dev Redis) may also be delivered: match ours only.
    const ours = () => mail.sent.filter((m) => m.text.includes(`token=${entityId}`));
    const started = Date.now();
    while (ours().length === 0 && Date.now() - started < 10_000) {
      await new Promise((r) => setTimeout(r, 50));
    }
    await new Promise((r) => setTimeout(r, 300));

    if (ours().length === 0) {
      const job = await queue.getJob(`email:verify-email:${entityId}`);
      throw new Error(`Email not sent: state=${await job?.getState()} (${job?.failedReason})`);
    }
    expect(ours()).toHaveLength(1);
    expect(ours()[0]).toMatchObject({ to: data.to, subject: expect.stringContaining('MediBook') });
    expect(await queue.getJob(`email:verify-email:${entityId}`)).toBeDefined();
  });
});
