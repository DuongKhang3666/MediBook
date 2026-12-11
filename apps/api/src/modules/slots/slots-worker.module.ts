import { Module } from '@nestjs/common';
import { AppointmentsCoreModule } from '../appointments/appointments-core.module';
import { BookingCoreModule } from '../booking/booking-core.module';
import { BookingQueueProcessor } from './booking-queue.processor';
import { SlotsCoreModule } from './slots-core.module';
import { SlotsScheduler } from './slots.scheduler';

/** Registered in the worker process, or in the API when RUN_WORKER_IN_API=true. */
@Module({
  imports: [SlotsCoreModule, BookingCoreModule, AppointmentsCoreModule],
  providers: [BookingQueueProcessor, SlotsScheduler],
})
export class SlotsWorkerModule {}
