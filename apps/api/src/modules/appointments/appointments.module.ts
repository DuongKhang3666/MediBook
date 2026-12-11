import { Module } from '@nestjs/common';
import { BookingCoreModule } from '../booking/booking-core.module';
import { SlotsCoreModule } from '../slots/slots-core.module';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';

/** `/appointments` HTTP API: hold, release, my appointments, detail. */
@Module({
  imports: [BookingCoreModule, SlotsCoreModule],
  controllers: [AppointmentsController],
  providers: [AppointmentsService],
})
export class AppointmentsModule {}
