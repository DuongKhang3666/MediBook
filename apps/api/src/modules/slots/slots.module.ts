import { Module } from '@nestjs/common';
import { SlotsController } from './slots.controller';
import { SlotsCoreModule } from './slots-core.module';

/** Public slot read API. */
@Module({
  imports: [SlotsCoreModule],
  controllers: [SlotsController],
  exports: [SlotsCoreModule],
})
export class SlotsModule {}
