import { Module } from '@nestjs/common';
import { BookingCoreModule } from '../booking/booking-core.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsCoreModule } from '../payments/payments-core.module';
import { SlotsCoreModule } from '../slots/slots-core.module';
import { AppointmentCancellationService } from './appointment-cancellation.service';

/**
 * Cancellation of CONFIRMED appointments, shared by the HTTP API (patient, admin) and the worker
 * (doctor's day off, after slot regeneration). It needs both booking and payments, and
 * PaymentsCoreModule already imports BookingCoreModule, so it cannot live in either of them.
 */
@Module({
  imports: [BookingCoreModule, PaymentsCoreModule, SlotsCoreModule, NotificationsModule],
  providers: [AppointmentCancellationService],
  exports: [AppointmentCancellationService],
})
export class AppointmentsCoreModule {}
