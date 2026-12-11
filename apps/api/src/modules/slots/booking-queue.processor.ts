import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { DelayedError, type Job } from 'bullmq';
import {
  BookingJob,
  type ExpireHoldJobData,
  type MarkNoShowJobData,
  QueueName,
  type RegenerateDoctorSlotsJobData,
} from '../../infra/queue/queue.constants';
import { AppointmentCancellationService } from '../appointments/appointment-cancellation.service';
import { AppointmentLifecycleService } from '../booking/appointment-lifecycle.service';
import { SlotGenerationService } from './slot-generation.service';

/**
 * The single consumer of the `booking` queue, dispatching by job name (a second
 * @Processor('booking') class would be a competing worker that takes jobs it does not know).
 * Handlers re-read current state from the DB and are idempotent (SYSTEM_DESIGN 9.2).
 */
@Processor(QueueName.BOOKING)
export class BookingQueueProcessor extends WorkerHost {
  private readonly logger = new Logger(BookingQueueProcessor.name);

  constructor(
    private readonly generation: SlotGenerationService,
    private readonly lifecycle: AppointmentLifecycleService,
    private readonly cancellation: AppointmentCancellationService,
  ) {
    super();
  }

  async process(job: Job, token?: string): Promise<unknown> {
    switch (job.name) {
      case BookingJob.GENERATE_SLOTS: {
        const result = await this.generation.generateForAllDoctors();
        // Safety net for no-show jobs that were never enqueued; never fails slot generation.
        await this.lifecycle
          .sweepOverdueNoShows()
          .catch((err: unknown) =>
            this.logger.error('No-show sweep failed', err instanceof Error ? err : String(err)),
          );
        // Also repairs a regeneration whose day-off cancellation failed for good. Throws (job
        // retries; regeneration is idempotent) if any cancellation failed.
        await this.cancellation.cancelDayOffConflicts();
        return result;
      }
      case BookingJob.REGENERATE_DOCTOR_SLOTS: {
        const { doctorId } = (job as Job<RegenerateDoctorSlotsJobData>).data;
        if (typeof doctorId !== 'string' || !doctorId) {
          this.logger.warn(`Job ${job.id ?? '-'} has no doctorId; skipped`);
          return undefined;
        }
        // Regenerate first (blocks free slots of the day off, so nobody books them meanwhile),
        // then cancel the CONFIRMED visits the day off covers (100% refund + notice).
        const result = await this.generation.regenerateDoctor(doctorId);
        const cancelled = await this.cancellation.cancelDayOffConflicts(doctorId);
        return { ...result, dayOffCancelled: cancelled };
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
      case BookingJob.MARK_NO_SHOW: {
        const { appointmentId } = (job as Job<MarkNoShowJobData>).data;
        if (typeof appointmentId !== 'string' || !appointmentId) {
          this.logger.warn(`Job ${job.id ?? '-'} has no appointmentId; skipped`);
          return undefined;
        }
        const result = await this.lifecycle.markNoShow(appointmentId);
        if (result.outcome !== 'NOT_DUE') return result.outcome;
        // Ran early (clock skew between hosts): park the job until it is due instead of burning
        // retry attempts. Without a lock token, fall back to a normal retry.
        if (!token) throw new Error(`No-show of ${appointmentId} is not due yet`);
        await job.moveToDelayed(result.dueAt.getTime(), token);
        throw new DelayedError();
      }
      default:
        this.logger.warn(`Unknown job "${job.name}" (${job.id ?? '-'})`);
        return undefined;
    }
  }
}
