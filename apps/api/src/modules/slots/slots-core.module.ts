import { Module } from '@nestjs/common';
import { Clock } from './clock';
import { SlotGenerationService } from './slot-generation.service';
import { SlotsQueryService } from './slots-query.service';

/** Slot services shared by the HTTP module and the worker module (no controllers, no processors). */
@Module({
  providers: [Clock, SlotGenerationService, SlotsQueryService],
  exports: [Clock, SlotGenerationService, SlotsQueryService],
})
export class SlotsCoreModule {}
