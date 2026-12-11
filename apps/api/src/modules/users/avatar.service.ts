import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  AVATAR_MAX_BYTES,
  AVATAR_MIME_TYPES,
  type AuthUser,
  type AvatarUploadUrlRequest,
  type AvatarUploadUrlResponse,
  ErrorCode,
} from '@medibook/shared';
import { Role } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AvatarStorage } from '../../infra/storage/object-storage';
import { DoctorsService } from '../doctors/doctors.service';
import { invalidateDoctorList, toAuthUser } from './user.mapper';

const UPLOAD_TTL_SECONDS = 5 * 60;
const EXT: Record<(typeof AVATAR_MIME_TYPES)[number], string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const keyPrefix = (userId: string) => `avatars/${userId}/`;

/**
 * Avatars in a public-read bucket (NEXT_STEPS P1-3, replaces Cloudinary). Same flow as medical
 * records: presigned PUT bound to type and size, then the API checks the stored object (HEAD)
 * before pointing `User.avatarUrl` at it.
 */
@Injectable()
export class AvatarService {
  private readonly logger = new Logger(AvatarService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: AvatarStorage,
    private readonly doctors: DoctorsService,
  ) {}

  async uploadUrl(userId: string, input: AvatarUploadUrlRequest): Promise<AvatarUploadUrlResponse> {
    this.assertConfigured();
    const fileKey = `${keyPrefix(userId)}${randomUUID()}.${EXT[input.mimeType]}`;
    const signed = await this.storage.presignPut(
      fileKey,
      input.mimeType,
      input.sizeBytes,
      UPLOAD_TTL_SECONDS,
    );
    return { uploadUrl: signed.url, fileKey, expiresAt: signed.expiresAt.toISOString() };
  }

  async set(userId: string, fileKey: string): Promise<AuthUser> {
    this.assertConfigured();
    // Only keys this API issued to this user (no path tricks, no other user's object).
    const prefix = keyPrefix(userId);
    if (
      !fileKey.startsWith(prefix) ||
      !/^[\w-]+\.(jpg|png|webp)$/.test(fileKey.slice(prefix.length))
    ) {
      throw new AppException(ErrorCode.RECORD_FILE_MISSING, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    const object = await this.storage.head(fileKey);
    if (!object) {
      throw new AppException(ErrorCode.RECORD_FILE_MISSING, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    if (!(AVATAR_MIME_TYPES as readonly string[]).includes(object.mimeType ?? '')) {
      await this.removeObject(fileKey);
      throw new AppException(ErrorCode.UNSUPPORTED_FILE_TYPE, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    if (object.sizeBytes > AVATAR_MAX_BYTES) {
      await this.removeObject(fileKey);
      throw new AppException(ErrorCode.FILE_TOO_LARGE, HttpStatus.PAYLOAD_TOO_LARGE);
    }
    return this.replace(userId, this.storage.publicUrl(fileKey));
  }

  async remove(userId: string): Promise<AuthUser> {
    return this.replace(userId, null);
  }

  private async replace(userId: string, avatarUrl: string | null): Promise<AuthUser> {
    const before = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { avatarUrl: true },
    });
    const user = await this.prisma.user.update({ where: { id: userId }, data: { avatarUrl } });
    // The old image is unreachable now; a leftover object only costs storage.
    const oldKey = before?.avatarUrl ? this.storage.keyFromUrl(before.avatarUrl) : null;
    if (oldKey && oldKey.startsWith(keyPrefix(userId)) && before?.avatarUrl !== avatarUrl) {
      await this.removeObject(oldKey);
    }
    if (user.role === Role.DOCTOR) await invalidateDoctorList(this.doctors, this.logger);
    return toAuthUser(user);
  }

  private assertConfigured(): void {
    if (!this.storage.configured) {
      throw new AppException(ErrorCode.STORAGE_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }

  private async removeObject(key: string): Promise<void> {
    await this.storage.delete(key).catch((err: unknown) => {
      this.logger.warn(`Could not delete avatar object ${key}: ${String(err)}`);
    });
  }
}
