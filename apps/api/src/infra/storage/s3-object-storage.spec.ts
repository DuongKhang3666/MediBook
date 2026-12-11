import { type AppConfigService } from '../../config/app-config.service';
import { S3ObjectStorage } from './s3-object-storage';

const configWith = (values: Record<string, unknown>) =>
  ({
    get: (key: string) => values[key],
  }) as unknown as AppConfigService;

const base = {
  S3_ENDPOINT: 'http://minio:9000',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'medibook',
  S3_SECRET_ACCESS_KEY: 'medibook-secret',
  S3_FORCE_PATH_STYLE: true,
};

describe('S3ObjectStorage presigned URLs', () => {
  it('signs against S3_ENDPOINT when no public endpoint is set', async () => {
    const storage = new S3ObjectStorage(configWith(base), 'medibook-records');

    const put = await storage.presignPut('records/a.pdf', 'application/pdf', 10, 60);
    const get = await storage.presignGet('records/a.pdf', 60);

    expect(new URL(put.url).host).toBe('minio:9000');
    expect(new URL(get.url).host).toBe('minio:9000');
  });

  it('signs against S3_PUBLIC_ENDPOINT when it is set', async () => {
    const storage = new S3ObjectStorage(
      configWith({ ...base, S3_PUBLIC_ENDPOINT: 'http://localhost:9000' }),
      'medibook-records',
    );

    const put = await storage.presignPut('records/a.pdf', 'application/pdf', 10, 60);
    const get = await storage.presignGet('records/a.pdf', 60, 'kết quả.pdf');

    expect(new URL(put.url).host).toBe('localhost:9000');
    expect(new URL(put.url).pathname).toBe('/medibook-records/records/a.pdf');
    expect(put.url).toContain('X-Amz-Signature=');
    expect(new URL(get.url).host).toBe('localhost:9000');
  });
});
