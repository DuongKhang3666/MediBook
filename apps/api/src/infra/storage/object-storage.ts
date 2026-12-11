/** Object storage (SYSTEM_DESIGN 11): private records bucket and public avatar bucket. Tests swap in a fake. */
export interface StoredObject {
  sizeBytes: number;
  mimeType: string | null;
}

export interface PresignedUrl {
  url: string;
  expiresAt: Date;
}

export abstract class ObjectStorage {
  /** False when credentials are missing; callers answer 503 STORAGE_UNAVAILABLE. */
  abstract readonly configured: boolean;
  /** PUT URL bound to the exact Content-Type and Content-Length. */
  abstract presignPut(
    key: string,
    mimeType: string,
    sizeBytes: number,
    ttlSeconds: number,
  ): Promise<PresignedUrl>;
  abstract presignGet(key: string, ttlSeconds: number, fileName?: string): Promise<PresignedUrl>;
  /** null when the object does not exist. */
  abstract head(key: string): Promise<StoredObject | null>;
  abstract delete(key: string): Promise<void>;
}

/** Public-read bucket for avatars: objects are served straight from `publicUrl(key)`. */
export abstract class AvatarStorage extends ObjectStorage {
  abstract publicUrl(key: string): string;
  /** The object key when `url` points into this bucket, otherwise null (e.g. a Google photo). */
  abstract keyFromUrl(url: string): string | null;
}
