import { Module } from '@nestjs/common';
import { SlotsCoreModule } from '../slots/slots-core.module';
import { AppointmentLifecycleService } from './appointment-lifecycle.service';
import { BookingJobs } from './booking-jobs';
import { HoldSideEffects } from './hold-side-effects';
import { HoldService } from './hold.service';

/**
 * Booking engine services, shared by the HTTP API, the worker (expire-hold) and the payments
 * module (confirmInTx / afterConfirmed). Needs the global Prisma, Redis, Queue and
 * RealtimeEmitter modules.
 */
@Module({
  imports: [SlotsCoreModule],
  providers: [HoldService, AppointmentLifecycleService, HoldSideEffects, BookingJobs],
  exports: [HoldService, AppointmentLifecycleService],
})
export class BookingCoreModule {}
