import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { AvatarStorage, ObjectStorage } from './object-storage';
import { S3AvatarStorage, S3ObjectStorage } from './s3-object-storage';

@Global()
@Module({
  providers: [
    {
      provide: ObjectStorage,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) =>
        new S3ObjectStorage(config, config.get('S3_BUCKET')),
    },
    {
      provide: AvatarStorage,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => new S3AvatarStorage(config),
    },
  ],
  exports: [ObjectStorage, AvatarStorage],
})
export class StorageModule {}
