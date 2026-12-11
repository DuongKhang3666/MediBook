import { type Job } from 'bullmq';
import { BookingJob } from '../../infra/queue/queue.constants';
import { type AppointmentLifecycleService } from '../booking/appointment-lifecycle.service';
import { BookingQueueProcessor } from './booking-queue.processor';
import { type SlotGenerationService } from './slot-generation.service';

describe('BookingQueueProcessor', () => {
  const generation = {
    generateForAllDoctors: jest.fn().mockResolvedValue([]),
    regenerateDoctor: jest.fn().mockResolvedValue({}),
  };
  const lifecycle = { expireHold: jest.fn().mockResolvedValue('EXPIRED') };
  const processor = new BookingQueueProcessor(
    generation as unknown as SlotGenerationService,
    lifecycle as unknown as AppointmentLifecycleService,
  );
  const job = (name: string, data: unknown = {}): Job => ({ name, data, id: 'j1' }) as Job;

  beforeEach(() => jest.clearAllMocks());

  it('dispatches generate-slots', async () => {
    await processor.process(job(BookingJob.GENERATE_SLOTS));
    expect(generation.generateForAllDoctors).toHaveBeenCalledTimes(1);
  });

  it('dispatches regenerate-doctor-slots with the doctor id', async () => {
    await processor.process(job(BookingJob.REGENERATE_DOCTOR_SLOTS, { doctorId: 'd1' }));
    expect(generation.regenerateDoctor).toHaveBeenCalledWith('d1');
  });

  it('skips malformed regenerate jobs and unknown job names without throwing', async () => {
    await expect(processor.process(job(BookingJob.REGENERATE_DOCTOR_SLOTS, {}))).resolves.toBe(
      undefined,
    );
    await expect(processor.process(job('something-else'))).resolves.toBe(undefined);
    expect(generation.regenerateDoctor).not.toHaveBeenCalled();
    expect(generation.generateForAllDoctors).not.toHaveBeenCalled();
  });

  it('dispatches expire-hold and throws when the hold is not due yet (BullMQ retries)', async () => {
    await expect(
      processor.process(job(BookingJob.EXPIRE_HOLD, { appointmentId: 'a1' })),
    ).resolves.toBe('EXPIRED');
    expect(lifecycle.expireHold).toHaveBeenCalledWith('a1');

    lifecycle.expireHold.mockResolvedValueOnce('NOT_DUE');
    await expect(
      processor.process(job(BookingJob.EXPIRE_HOLD, { appointmentId: 'a1' })),
    ).rejects.toThrow('not due');

    await expect(processor.process(job(BookingJob.EXPIRE_HOLD, {}))).resolves.toBe(undefined);
    expect(lifecycle.expireHold).toHaveBeenCalledTimes(2);
  });
});
