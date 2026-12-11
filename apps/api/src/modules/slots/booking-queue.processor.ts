import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job } from 'bullmq';
import {
  BookingJob,
  type ExpireHoldJobData,
  QueueName,
  type RegenerateDoctorSlotsJobData,
} from '../../infra/queue/queue.constants';
import { AppointmentLifecycleService } from '../booking/appointment-lifecycle.service';
import { SlotGenerationService } from './slot-generation.service';

/**
 * The single consumer of the `booking` queue, dispatching by job name (a second
 * @Processor('booking') class would be a competing worker that takes jobs it does not know).
 * TODO(phase-5): `mark-no-show`.
 * Handlers re-read current state from the DB and are idempotent (SYSTEM_DESIGN 9.2).
 */
@Processor(QueueName.BOOKING)
export class BookingQueueProcessor extends WorkerHost {
  private readonly logger = new Logger(BookingQueueProcessor.name);

  constructor(
    private readonly generation: SlotGenerationService,
    private readonly lifecycle: AppointmentLifecycleService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case BookingJob.GENERATE_SLOTS:
        return this.generation.generateForAllDoctors();
      case BookingJob.REGENERATE_DOCTOR_SLOTS: {
        const { doctorId } = (job as Job<RegenerateDoctorSlotsJobData>).data;
        if (typeof doctorId !== 'string' || !doctorId) {
          this.logger.warn(`Job ${job.id ?? '-'} has no doctorId; skipped`);
          return undefined;
        }
        return this.generation.regenerateDoctor(doctorId);
      }
      case BookingJob.EXPIRE_HOLD: {
        const { appointmentId } = (job as Job<ExpireHoldJobData>).data;
        if (typeof appointmentId !== 'string' || !appointmentId) {
          this.logger.warn(`Job ${job.id ?? '-'} has no appointmentId; skipped`);
          return undefined;
        }
        const outcome = await this.lifecycle.expireHold(appointmentId);
        // Ran before holdExpiresAt (clock skew between hosts): throw so BullMQ retries later.
        if (outcome === 'NOT_DUE') throw new Error(`Hold ${appointmentId} is not due yet`);
        return outcome;
      }
      default:
        this.logger.warn(`Unknown job "${job.name}" (${job.id ?? '-'})`);
        return undefined;
    }
  }
}
