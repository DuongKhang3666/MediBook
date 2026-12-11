import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Global, Injectable, Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import { BookingJob, jobId, QueueName, type RegenerateDoctorSlotsJobData } from './queue.constants';

/**
 * Producer for booking jobs that request handlers trigger. Processors live in
 * modules/slots (owned by the booking-realtime area). Call after the DB change committed.
 */
@Injectable()
export class BookingJobsProducer {
  constructor(@InjectQueue(QueueName.BOOKING) private readonly queue: Queue) {}

  async regenerateDoctorSlots(doctorId: string): Promise<void> {
    const data: RegenerateDoctorSlotsJobData = { doctorId };
    await this.queue.add(BookingJob.REGENERATE_DOCTOR_SLOTS, data, {
      // `regen:{doctorId}:{ts-uuid}` (SYSTEM_DESIGN 9.1): every change gets its own run, even two
      // in the same millisecond.
      jobId: jobId('regen', doctorId, `${Date.now()}-${randomUUID()}`),
    });
  }
}

@Global()
@Module({ providers: [BookingJobsProducer], exports: [BookingJobsProducer] })
export class BookingJobsModule {}
