import { type AuthUser, type Role } from '@medibook/shared';
import { type User } from '@prisma/client';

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
