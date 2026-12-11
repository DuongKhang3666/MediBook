import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { type AppConfigService } from '../../config/app-config.service';
import {
  AvatarStorage,
  ObjectStorage,
  type PresignedUrl,
  type StoredObject,
} from './object-storage';

const hasCredentials = (config: AppConfigService) =>
  Boolean(config.get('S3_ACCESS_KEY_ID') && config.get('S3_SECRET_ACCESS_KEY'));

/**
 * AWS S3, Cloudflare R2 (S3_ENDPOINT) or MinIO in dev (S3_FORCE_PATH_STYLE). One instance per
 * bucket; both buckets share the endpoint and credentials.
 *
 * Presigned URLs are signed against S3_PUBLIC_ENDPOINT when it is set: the signature covers the
 * host, so a URL signed for an internal host (http://minio:9000 inside docker compose) cannot be
 * rewritten for the browser afterwards. HEAD and DELETE keep using S3_ENDPOINT.
 */
export class S3ObjectStorage extends ObjectStorage {
  readonly configured: boolean;
  private clientInstance: S3Client | null = null;
  private signerInstance: S3Client | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly bucket: string,
  ) {
    super();
    this.configured = hasCredentials(config);
  }

  /** Created on first use, so an unconfigured dev or test environment never touches the SDK. */
  private get client(): S3Client {
    this.clientInstance ??= this.createClient(this.config.get('S3_ENDPOINT'));
    return this.clientInstance;
  }

  /** Signs browser-facing URLs; the same client as `client` unless S3_PUBLIC_ENDPOINT is set. */
  private get signer(): S3Client {
    const publicEndpoint = this.config.get('S3_PUBLIC_ENDPOINT');
    if (!publicEndpoint) return this.client;
    this.signerInstance ??= this.createClient(publicEndpoint);
    return this.signerInstance;
  }

  private createClient(endpoint: string | undefined): S3Client {
    return new S3Client({
      // R2 accepts "auto"; an empty value from .env must not reach the SDK.
      region: this.config.get('S3_REGION') || 'auto',
      endpoint: endpoint || undefined,
      forcePathStyle: this.config.get('S3_FORCE_PATH_STYLE'),
      credentials: {
        accessKeyId: this.config.get('S3_ACCESS_KEY_ID') ?? '',
        secretAccessKey: this.config.get('S3_SECRET_ACCESS_KEY') ?? '',
      },
    });
  }

  async presignPut(
    key: string,
    mimeType: string,
    sizeBytes: number,
    ttlSeconds: number,
  ): Promise<PresignedUrl> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: mimeType,
      ContentLength: sizeBytes,
    });
    const url = await getSignedUrl(this.signer, command, { expiresIn: ttlSeconds });
    return { url, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
  }

  async presignGet(key: string, ttlSeconds: number, fileName?: string): Promise<PresignedUrl> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: fileName
        ? `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`
        : undefined,
    });
    const url = await getSignedUrl(this.signer, command, { expiresIn: ttlSeconds });
    return { url, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { sizeBytes: res.ContentLength ?? 0, mimeType: res.ContentType ?? null };
    } catch (err) {
      if (err instanceof NotFound) return null;
      if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404) return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

/** Public-read avatar bucket (S3_AVATAR_BUCKET), served from S3_AVATAR_PUBLIC_URL. */
export class S3AvatarStorage extends AvatarStorage {
  readonly configured: boolean;
  private readonly store: S3ObjectStorage;
  private readonly baseUrl: string;

  constructor(config: AppConfigService) {
    super();
    this.store = new S3ObjectStorage(config, config.get('S3_AVATAR_BUCKET'));
    this.baseUrl = (config.get('S3_AVATAR_PUBLIC_URL') ?? '').replace(/\/+$/, '');
    this.configured = this.store.configured && this.baseUrl !== '';
  }

  publicUrl(key: string): string {
    return `${this.baseUrl}/${key}`;
  }

  keyFromUrl(url: string): string | null {
    const prefix = `${this.baseUrl}/`;
    return this.baseUrl !== '' && url.startsWith(prefix) ? url.slice(prefix.length) : null;
  }

  presignPut(key: string, mimeType: string, sizeBytes: number, ttl: number) {
    return this.store.presignPut(key, mimeType, sizeBytes, ttl);
  }
  presignGet(key: string, ttl: number, fileName?: string) {
    return this.store.presignGet(key, ttl, fileName);
  }
  head(key: string) {
    return this.store.head(key);
  }
  delete(key: string) {
    return this.store.delete(key);
  }
}
