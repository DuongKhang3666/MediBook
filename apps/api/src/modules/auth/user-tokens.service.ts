import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@medibook/shared';
import { type Prisma, type UserTokenType } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../infra/prisma/prisma.service';

type Db = PrismaService | Prisma.TransactionClient;

export interface IssuedUserToken {
  id: string;
  /** Raw token: only ever sent in the email link, never stored. */
  token: string;
  expiresAt: Date;
}

/** One-time email tokens (verify email, password reset, doctor invite). */
@Injectable()
export class UserTokensService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Issues a new token and voids any unused one of the same type, so only the latest link
   * works. The user row is locked so concurrent issues cannot both leave a live token.
   */
  async issue(
    userId: string,
    type: UserTokenType,
    ttlSeconds: number,
    db?: Prisma.TransactionClient,
  ): Promise<IssuedUserToken> {
    if (!db) return this.prisma.$transaction((tx) => this.issue(userId, type, ttlSeconds, tx));
    await db.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    await db.userToken.deleteMany({ where: { userId, type, usedAt: null } });
    const row = await db.userToken.create({
      data: { userId, type, tokenHash: hashToken(token), expiresAt },
    });
    return { id: row.id, token, expiresAt };
  }

  /** Voids pending links of a type, e.g. reset links after the password was changed. */
  async revokePending(userId: string, type: UserTokenType, db: Db = this.prisma): Promise<void> {
    await db.userToken.deleteMany({ where: { userId, type, usedAt: null } });
  }

  /**
   * Marks the token used with a conditional update, so concurrent requests with the same
   * link cannot both succeed. Returns the owner's user id. With `ownerId`, a token that
   * belongs to someone else is rejected without being burnt.
   */
  async consume(
    token: string,
    type: UserTokenType,
    db: Db = this.prisma,
    ownerId?: string,
  ): Promise<string> {
    const tokenHash = hashToken(token);
    const now = new Date();
    const { count } = await db.userToken.updateMany({
      where: {
        tokenHash,
        type,
        usedAt: null,
        expiresAt: { gt: now },
        ...(ownerId && { userId: ownerId }),
      },
      data: { usedAt: now },
    });
    if (count !== 1) throw invalidToken();
    const row = await db.userToken.findUnique({ where: { tokenHash }, select: { userId: true } });
    if (!row) throw invalidToken();
    return row.userId;
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function invalidToken(): AppException {
  return new AppException(
    ErrorCode.TOKEN_INVALID_OR_EXPIRED,
    HttpStatus.BAD_REQUEST,
    'Token is invalid or expired',
  );
}
