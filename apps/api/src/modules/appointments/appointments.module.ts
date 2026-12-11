import { Module } from '@nestjs/common';
import { BookingCoreModule } from '../booking/booking-core.module';
import { SlotsCoreModule } from '../slots/slots-core.module';
import { AdminAppointmentsController } from './admin-appointments.controller';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsCoreModule } from './appointments-core.module';
import { AppointmentsService } from './appointments.service';
import { DoctorAppointmentsController } from './doctor-appointments.controller';
import { StaffAppointmentsService } from './staff-appointments.service';

/**
 * Appointments HTTP API: `/appointments` (hold, release, cancel, mine, detail),
 * `/doctor/appointments` (day list, check-in, complete, no-show) and `/admin/appointments`
 * (list, cancel).
 */
@Module({
  imports: [BookingCoreModule, SlotsCoreModule, AppointmentsCoreModule],
  controllers: [AppointmentsController, DoctorAppointmentsController, AdminAppointmentsController],
  providers: [AppointmentsService, StaffAppointmentsService],
})
export class AppointmentsModule {}
