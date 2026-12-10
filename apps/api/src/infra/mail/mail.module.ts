import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { MailSender, ResendMailSender, SmtpMailSender } from './mail-sender';

@Module({
  providers: [
    {
      provide: MailSender,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): MailSender =>
        config.get('RESEND_API_KEY') ? new ResendMailSender(config) : new SmtpMailSender(config),
    },
  ],
  exports: [MailSender],
})
export class MailModule {}
