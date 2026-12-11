import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Queue } from 'bullmq';
import { formatInTimeZone } from 'date-fns-tz';
import { AppConfigService } from '../../config/app-config.service';
import { BookingJob, jobId, QueueName } from '../../infra/queue/queue.constants';
import { Clock } from './clock';

export const GENERATE_SLOTS_SCHEDULER_ID = 'generate-slots-daily';
/** 00:10 every day, evaluated in CLINIC_TIMEZONE (SYSTEM_DESIGN 6.1). */
export const GENERATE_SLOTS_CRON = '10 0 * * *';

/**
 * Worker-side bootstrap: upserts the daily `generate-slots` job scheduler and enqueues one run
 * now (deduped per clinic-local day) so a fresh database gets slots without waiting for midnight.
 */
@Injectable()
export class SlotsScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(SlotsScheduler.name);

  constructor(
    @InjectQueue(QueueName.BOOKING) private readonly queue: Queue,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const tz = this.config.get('CLINIC_TIMEZONE');
    try {
      await this.queue.upsertJobScheduler(
        GENERATE_SLOTS_SCHEDULER_ID,
        { pattern: GENERATE_SLOTS_CRON, tz },
        { name: BookingJob.GENERATE_SLOTS, data: {} },
      );
      const day = formatInTimeZone(this.clock.now(), tz, 'yyyyMMdd');
      // `generate-slots-{yyyyMMdd}`: BullMQ ignores the add while that job id is still retained.
      await this.queue.add(BookingJob.GENERATE_SLOTS, {}, { jobId: jobId('generate-slots', day) });
    } catch (err) {
      // Never block worker start-up; the next boot or the scheduler will catch up.
      this.logger.error('Failed to schedule generate-slots', err as Error);
    }
  }
}
