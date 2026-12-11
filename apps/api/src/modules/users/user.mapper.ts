import { type AuthUser, type Role } from '@medibook/shared';
import { type Logger } from '@nestjs/common';
import { type User } from '@prisma/client';
import { type DoctorsService } from '../doctors/doctors.service';

export function toAuthUser(user: User): AuthUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role as Role,
    phone: user.phone,
    avatarUrl: user.avatarUrl,
    emailVerified: user.emailVerifiedAt !== null,
  };
}

/** Doctor cards show name and avatar; a stale cache entry only lasts 60s, so failures are logged. */
export async function invalidateDoctorList(doctors: DoctorsService, logger: Logger): Promise<void> {
  try {
    await doctors.invalidateList();
  } catch (err) {
    logger.warn(`Doctor list cache invalidation failed: ${String(err)}`);
  }
}
