/** Private object storage for medical records (SYSTEM_DESIGN 11). Tests swap in a fake. */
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
