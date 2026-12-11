import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  type AuthUser,
  type ChangePasswordInput,
  ErrorCode,
  type UpdateMeInput,
} from '@medibook/shared';
import { Role, UserTokenType } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { RateLimiterService } from '../../common/rate-limit/rate-limiter.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { PasswordService } from '../auth/password.service';
import { TokenService } from '../auth/token.service';
import { DoctorsService } from '../doctors/doctors.service';
import { invalidateDoctorList, toAuthUser } from './user.mapper';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly rateLimiter: RateLimiterService,
    private readonly doctors: DoctorsService,
  ) {}

  async getMe(userId: string): Promise<AuthUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND, 'User not found');
    return toAuthUser(user);
  }

  async updateMe(userId: string, input: UpdateMeInput): Promise<AuthUser> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { fullName: input.fullName, phone: input.phone },
    });
    if (user.role === Role.DOCTOR && input.fullName !== undefined) {
      await invalidateDoctorList(this.doctors, this.logger);
    }
    return toAuthUser(user);
  }

  /**
   * Changing the password ends every session: tokenVersion is bumped (invalidates
   * outstanding access tokens) and all refresh tokens are revoked.
   */
  async changePassword(userId: string, input: ChangePasswordInput): Promise<void> {
    // Limits guessing the current password with a stolen access token.
    await this.rateLimiter.consume(`change-password:${userId}`, 5, 60);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (
      !user?.passwordHash ||
      !(await this.passwords.verify(user.passwordHash, input.currentPassword))
    ) {
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        HttpStatus.BAD_REQUEST,
        'Current password is incorrect',
      );
    }
    const passwordHash = await this.passwords.hash(input.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      });
      await this.tokens.revokeAllForUser(userId, tx);
      // A reset link requested earlier must not undo the change.
      await tx.userToken.deleteMany({
        where: { userId, type: UserTokenType.PASSWORD_RESET, usedAt: null },
      });
    });
  }
}
