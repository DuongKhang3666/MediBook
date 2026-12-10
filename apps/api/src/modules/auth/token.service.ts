import { createHash, randomBytes } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ErrorCode, type Role } from '@medibook/shared';
import { type Prisma, type User } from '@prisma/client';
import { type AccessTokenClaims } from '../../common/auth/auth-principal';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { parseDurationSeconds } from './duration';

export interface ClientMeta {
  userAgent?: string;
  ip?: string;
}

export interface IssuedRefreshToken {
  id: string;
  /** Raw token: only ever sent to the client in the httpOnly cookie. */
  token: string;
  expiresAt: Date;
}

type Db = PrismaService | Prisma.TransactionClient;

class RotationRaceLost extends Error {}

/**
 * Access tokens: JWT HS256 `{ sub, role, tv }`.
 * Refresh tokens: 256-bit random strings, stored as SHA-256, rotated on every use;
 * presenting a revoked token revokes its whole family (SYSTEM_DESIGN 10.1).
 */
@Injectable()
export class TokenService {
  readonly accessTtlSeconds: number;
  readonly refreshTtlMs: number;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    config: AppConfigService,
  ) {
    this.accessTtlSeconds = parseDurationSeconds(config.get('JWT_ACCESS_TTL'));
    this.refreshTtlMs = config.get('REFRESH_TOKEN_TTL_DAYS') * 86_400_000;
  }

  signAccessToken(user: Pick<User, 'id' | 'role' | 'tokenVersion'>): string {
    const claims: AccessTokenClaims = {
      sub: user.id,
      role: user.role as Role,
      tv: user.tokenVersion,
    };
    return this.jwt.sign(claims);
  }

  static hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Starts a new family (login) or continues one (rotation). */
  async issueRefreshToken(
    user: Pick<User, 'id' | 'tokenVersion'>,
    meta: ClientMeta,
    familyId: string = randomBytes(16).toString('hex'),
    db: Db = this.prisma,
  ): Promise<IssuedRefreshToken> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.refreshTtlMs);
    const row = await db.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: TokenService.hash(token),
        familyId,
        tokenVersion: user.tokenVersion,
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 512),
        ip: meta.ip,
      },
      select: { id: true },
    });
    return { id: row.id, token, expiresAt };
  }

  /**
   * Exchanges a refresh token for a new one in the same family.
   * The old row is revoked with a conditional update, so two concurrent uses of the
   * same token cannot both succeed: the loser is treated as reuse.
   */
  async rotate(
    token: string,
    meta: ClientMeta,
  ): Promise<{ user: User; refresh: IssuedRefreshToken }> {
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: TokenService.hash(token) },
      include: { user: true },
    });
    if (!existing) throw invalidRefreshToken();
    if (existing.revokedAt) {
      await this.revokeFamily(existing.familyId);
      throw reused();
    }
    if (existing.expiresAt <= new Date()) throw invalidRefreshToken();
    if (!existing.user.isActive) {
      await this.revokeFamily(existing.familyId);
      throw new AppException(ErrorCode.ACCOUNT_DISABLED, HttpStatus.FORBIDDEN, 'Account disabled');
    }
    // Issued before a password change/reset: that session was ended. Also closes the race
    // where a rotation commits a new token just after revokeAllForUser ran.
    if (existing.tokenVersion !== existing.user.tokenVersion) {
      await this.revokeFamily(existing.familyId);
      throw invalidRefreshToken();
    }

    try {
      const refresh = await this.prisma.$transaction(async (tx) => {
        const next = await this.issueRefreshToken(existing.user, meta, existing.familyId, tx);
        const { count } = await tx.refreshToken.updateMany({
          where: { id: existing.id, revokedAt: null },
          data: { revokedAt: new Date(), replacedBy: next.id },
        });
        if (count !== 1) throw new RotationRaceLost();
        return next;
      });
      return { user: existing.user, refresh };
    } catch (err) {
      if (err instanceof RotationRaceLost) {
        await this.revokeFamily(existing.familyId);
        throw reused();
      }
      throw err;
    }
  }

  /**
   * Logout: revokes the whole rotation chain of the presented token (this device's session).
   * Unknown tokens are ignored so logout is always safe to call.
   */
  async revokeByToken(token: string): Promise<void> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: TokenService.hash(token) },
      select: { familyId: true },
    });
    if (row) await this.revokeFamily(row.familyId);
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string, db: Db = this.prisma): Promise<void> {
    await db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

function invalidRefreshToken(): AppException {
  return new AppException(ErrorCode.UNAUTHORIZED, HttpStatus.UNAUTHORIZED, 'Invalid refresh token');
}

function reused(): AppException {
  return new AppException(
    ErrorCode.REFRESH_TOKEN_REUSED,
    HttpStatus.UNAUTHORIZED,
    'Refresh token reuse detected; please sign in again',
  );
}
