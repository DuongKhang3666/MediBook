import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job } from 'bullmq';
import {
  BookingJob,
  QueueName,
  type RegenerateDoctorSlotsJobData,
} from '../../infra/queue/queue.constants';
import { SlotGenerationService } from './slot-generation.service';

/**
 * The single consumer of the `booking` queue, dispatching by job name. Phase 3 adds
 * `expire-hold` / `mark-no-show` cases here: a second @Processor('booking') class would be a
 * competing worker that takes jobs it does not know.
 * Handlers re-read current state from the DB and are idempotent (SYSTEM_DESIGN 9.2).
 */
@Processor(QueueName.BOOKING)
export class BookingQueueProcessor extends WorkerHost {
  private readonly logger = new Logger(BookingQueueProcessor.name);

  constructor(private readonly generation: SlotGenerationService) {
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
      default:
        this.logger.warn(`Unknown job "${job.name}" (${job.id ?? '-'})`);
        return undefined;
    }
  }
}
