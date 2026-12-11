import { Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { AppConfigService } from '../../config/app-config.service';

export interface MailAttachment {
  filename: string;
  /** UTF-8 text content (e.g. an .ics file). */
  content: string;
  contentType: string;
}

export interface OutgoingMail {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: MailAttachment[];
}

/** Transport abstraction: SMTP (Mailpit in dev) or Resend (SYSTEM_DESIGN 9.3, 17.4). */
export abstract class MailSender {
  abstract send(mail: OutgoingMail): Promise<void>;
}

@Injectable()
export class SmtpMailSender extends MailSender {
  private readonly transporter: Transporter;

  constructor(private readonly config: AppConfigService) {
    super();
    this.transporter = createTransport({
      host: config.get('SMTP_HOST'),
      port: config.get('SMTP_PORT'),
      secure: false,
    });
  }

  async send(mail: OutgoingMail): Promise<void> {
    await this.transporter.sendMail({ from: this.config.get('MAIL_FROM'), ...mail });
  }
}

@Injectable()
export class ResendMailSender extends MailSender {
  private readonly logger = new Logger(ResendMailSender.name);

  constructor(private readonly config: AppConfigService) {
    super();
  }

  async send(mail: OutgoingMail): Promise<void> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.get('RESEND_API_KEY') ?? ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.get('MAIL_FROM'),
        to: mail.to,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        // Resend takes base64 content.
        attachments: mail.attachments?.map((a) => ({
          filename: a.filename,
          content: Buffer.from(a.content, 'utf8').toString('base64'),
          content_type: a.contentType,
        })),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // Body may echo the recipient; log status only (SYSTEM_DESIGN 14: no PII in logs).
      this.logger.warn(`Resend responded ${res.status}`);
      throw new Error(`Resend request failed with status ${res.status}`);
    }
  }
}
