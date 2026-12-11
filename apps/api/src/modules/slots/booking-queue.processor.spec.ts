import { DelayedError, type Job } from 'bullmq';
import { BookingJob } from '../../infra/queue/queue.constants';
import { type AppointmentCancellationService } from '../appointments/appointment-cancellation.service';
import { type AppointmentLifecycleService } from '../booking/appointment-lifecycle.service';
import { BookingQueueProcessor } from './booking-queue.processor';
import { type SlotGenerationService } from './slot-generation.service';

describe('BookingQueueProcessor', () => {
  const generation = {
    generateForAllDoctors: jest.fn().mockResolvedValue([]),
    regenerateDoctor: jest.fn().mockResolvedValue({}),
  };
  const lifecycle = {
    expireHold: jest.fn().mockResolvedValue('EXPIRED'),
    markNoShow: jest.fn().mockResolvedValue({ outcome: 'NO_SHOW' }),
    sweepOverdueNoShows: jest.fn().mockResolvedValue(0),
  };
  const cancellation = { cancelDayOffConflicts: jest.fn().mockResolvedValue(0) };
  const processor = new BookingQueueProcessor(
    generation as unknown as SlotGenerationService,
    lifecycle as unknown as AppointmentLifecycleService,
    cancellation as unknown as AppointmentCancellationService,
  );
  const job = (name: string, data: unknown = {}): Job => ({ name, data, id: 'j1' }) as Job;

  beforeEach(() => jest.clearAllMocks());

  it('dispatches generate-slots', async () => {
    await processor.process(job(BookingJob.GENERATE_SLOTS));
    expect(generation.generateForAllDoctors).toHaveBeenCalledTimes(1);
    expect(lifecycle.sweepOverdueNoShows).toHaveBeenCalledTimes(1);
    expect(cancellation.cancelDayOffConflicts).toHaveBeenCalledWith();
  });

  it('keeps generate-slots successful when the no-show sweep fails', async () => {
    lifecycle.sweepOverdueNoShows.mockRejectedValueOnce(new Error('db down'));
    await processor.process(job(BookingJob.GENERATE_SLOTS));
    expect(generation.generateForAllDoctors).toHaveBeenCalledTimes(1);
  });

  it('dispatches regenerate-doctor-slots with the doctor id', async () => {
    await processor.process(job(BookingJob.REGENERATE_DOCTOR_SLOTS, { doctorId: 'd1' }));
    expect(generation.regenerateDoctor).toHaveBeenCalledWith('d1');
  });

  it('cancels day-off conflicts after regenerating, and fails the job if that fails', async () => {
    await expect(
      processor.process(job(BookingJob.REGENERATE_DOCTOR_SLOTS, { doctorId: 'd1' })),
    ).resolves.toEqual({ dayOffCancelled: 0 });
    expect(cancellation.cancelDayOffConflicts).toHaveBeenCalledWith('d1');
    expect(generation.regenerateDoctor.mock.invocationCallOrder[0]).toBeLessThan(
      cancellation.cancelDayOffConflicts.mock.invocationCallOrder[0]!,
    );

    cancellation.cancelDayOffConflicts.mockRejectedValueOnce(new Error('db down'));
    await expect(
      processor.process(job(BookingJob.REGENERATE_DOCTOR_SLOTS, { doctorId: 'd1' })),
    ).rejects.toThrow('db down');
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

  it('dispatches mark-no-show and returns the outcome', async () => {
    await expect(
      processor.process(job(BookingJob.MARK_NO_SHOW, { appointmentId: 'a1' })),
    ).resolves.toBe('NO_SHOW');
    expect(lifecycle.markNoShow).toHaveBeenCalledWith('a1');

    lifecycle.markNoShow.mockResolvedValueOnce({ outcome: 'NOOP' });
    await expect(
      processor.process(job(BookingJob.MARK_NO_SHOW, { appointmentId: 'a1' })),
    ).resolves.toBe('NOOP');

    await expect(processor.process(job(BookingJob.MARK_NO_SHOW, {}))).resolves.toBe(undefined);
    expect(lifecycle.markNoShow).toHaveBeenCalledTimes(2);
  });

  it('re-delays a mark-no-show job that ran early instead of failing it', async () => {
    const dueAt = new Date('2026-12-16T03:00:00.000Z');
    lifecycle.markNoShow.mockResolvedValueOnce({ outcome: 'NOT_DUE', dueAt });
    const moveToDelayed = jest.fn().mockResolvedValue(undefined);
    const early = { ...job(BookingJob.MARK_NO_SHOW, { appointmentId: 'a1' }), moveToDelayed };
    await expect(processor.process(early as unknown as Job, 'tok')).rejects.toBeInstanceOf(
      DelayedError,
    );
    expect(moveToDelayed).toHaveBeenCalledWith(dueAt.getTime(), 'tok');

    lifecycle.markNoShow.mockResolvedValueOnce({ outcome: 'NOT_DUE', dueAt });
    await expect(
      processor.process(job(BookingJob.MARK_NO_SHOW, { appointmentId: 'a1' })),
    ).rejects.toThrow('not due');
  });
});
