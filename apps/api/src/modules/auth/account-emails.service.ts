import { Injectable, Logger } from '@nestjs/common';
import { UserTokenType, type User } from '@prisma/client';
import { AppConfigService } from '../../config/app-config.service';
import { EmailQueueService } from '../notifications/email-queue.service';
import { UserTokensService } from './user-tokens.service';

/** Token lifetimes: verify 24h, reset 60 min, invite 72h (SYSTEM_DESIGN 10.4). */
export const TOKEN_TTL_SECONDS = {
  EMAIL_VERIFY: 24 * 3600,
  PASSWORD_RESET: 60 * 60,
  INVITE: 72 * 3600,
} as const satisfies Record<UserTokenType, number>;

type Recipient = Pick<User, 'id' | 'email' | 'fullName'>;

/** Issues one-time tokens and enqueues the matching account email. */
@Injectable()
export class AccountEmailsService {
  private readonly logger = new Logger(AccountEmailsService.name);

  constructor(
    private readonly tokens: UserTokensService,
    private readonly emails: EmailQueueService,
    private readonly config: AppConfigService,
  ) {}

  async sendEmailVerification(user: Recipient): Promise<void> {
    const issued = await this.tokens.issue(
      user.id,
      UserTokenType.EMAIL_VERIFY,
      TOKEN_TTL_SECONDS.EMAIL_VERIFY,
    );
    await this.emails.enqueue(
      {
        template: 'verify-email',
        to: user.email,
        props: {
          fullName: user.fullName,
          verifyUrl: this.link('/verify-email', issued.token),
          expiresInHours: TOKEN_TTL_SECONDS.EMAIL_VERIFY / 3600,
        },
      },
      issued.id,
    );
  }

  async sendPasswordReset(user: Recipient): Promise<void> {
    const issued = await this.tokens.issue(
      user.id,
      UserTokenType.PASSWORD_RESET,
      TOKEN_TTL_SECONDS.PASSWORD_RESET,
    );
    await this.emails.enqueue(
      {
        template: 'reset-password',
        to: user.email,
        props: {
          fullName: user.fullName,
          resetUrl: this.link('/reset-password', issued.token),
          expiresInMinutes: TOKEN_TTL_SECONDS.PASSWORD_RESET / 60,
        },
      },
      issued.id,
    );
  }

  /** Called by admin doctor creation (Phase 6) after the user row is committed. */
  async sendDoctorInvite(user: Recipient): Promise<void> {
    const issued = await this.tokens.issue(user.id, UserTokenType.INVITE, TOKEN_TTL_SECONDS.INVITE);
    await this.emails.enqueue(
      {
        template: 'doctor-invite',
        to: user.email,
        props: {
          fullName: user.fullName,
          acceptUrl: this.link('/accept-invite', issued.token),
          expiresInHours: TOKEN_TTL_SECONDS.INVITE / 3600,
        },
      },
      issued.id,
    );
  }

  /** Best effort: the action already succeeded; the user can ask for a new link. */
  async trySend(kind: string, send: () => Promise<void>): Promise<void> {
    try {
      await send();
    } catch (err) {
      this.logger.error(`Could not enqueue ${kind} email`, err instanceof Error ? err.stack : err);
    }
  }

  private link(path: string, token: string): string {
    const url = new URL(path, this.config.get('APP_URL'));
    url.searchParams.set('token', token);
    return url.toString();
  }
}
