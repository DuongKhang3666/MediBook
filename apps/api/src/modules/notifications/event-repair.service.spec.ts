import { type Queue } from 'bullmq';
import type Redis from 'ioredis';
import { type PrismaService } from '../../infra/prisma/prisma.service';
import { EventRepairService, MAX_REPAIRS_PER_EVENT } from './event-repair.service';
import {
  DomainEvent,
  type DomainEventJobData,
  domainEventJobId,
  type NotificationEventsProducer,
} from './notification-events';

const EVENT: DomainEventJobData = {
  event: DomainEvent.APPOINTMENT_CONFIRMED,
  appointmentId: 'appt1',
};

function fakeJob(state: string) {
  return {
    getState: jest.fn().mockResolvedValue(state),
    retry: jest.fn().mockResolvedValue(undefined),
    remove: jest.fn().mockResolvedValue(undefined),
  };
}

function setup(job: ReturnType<typeof fakeJob> | undefined, rows = { confirmed: ['appt1'] }) {
  const counters = new Map<string, number>();
  const expire = jest.fn();
  const redis = {
    multi: jest.fn(() => {
      let key = '';
      const chain = {
        incr: (k: string) => ((key = k), chain),
        expire: (...args: unknown[]) => (expire(...args), chain),
        exec: async () => {
          const next = (counters.get(key) ?? 0) + 1;
          counters.set(key, next);
          return [
            [null, next],
            [null, 1],
          ];
        },
      };
      return chain;
    }),
  };
  const queue = { getJob: jest.fn().mockResolvedValue(job) };
  const events = { publish: jest.fn().mockResolvedValue(undefined) };
  const prisma = {
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce(rows.confirmed.map((id) => ({ id })))
      .mockResolvedValueOnce([]),
  };
  const service = new EventRepairService(
    prisma as unknown as PrismaService,
    events as unknown as NotificationEventsProducer,
    queue as unknown as Queue,
    redis as unknown as Redis,
  );
  return { service, queue, events, redis, expire };
}

describe('EventRepairService', () => {
  it('looks the job up by the producer jobId', async () => {
    const { service, queue } = setup(undefined);
    await service.repairOne(EVENT);
    expect(queue.getJob).toHaveBeenCalledWith(domainEventJobId(EVENT));
    expect(domainEventJobId(EVENT)).toBe('event:appointment-confirmed:appt1');
  });

  it('publishes again when the job is gone', async () => {
    const { service, events } = setup(undefined);
    expect(await service.repairOne(EVENT)).toBe('published');
    expect(events.publish).toHaveBeenCalledWith(EVENT);
  });

  it('retries a failed job with fresh attempts instead of publishing', async () => {
    const job = fakeJob('failed');
    const { service, events } = setup(job);
    expect(await service.repairOne(EVENT)).toBe('retried');
    expect(job.retry).toHaveBeenCalledWith('failed', { resetAttemptsMade: true });
    expect(events.publish).not.toHaveBeenCalled();
  });

  it.each(['waiting', 'delayed', 'active', 'prioritized'])('leaves a %s job alone', async (s) => {
    const job = fakeJob(s);
    const { service, events, redis } = setup(job);
    expect(await service.repairOne(EVENT)).toBe('pending');
    expect(job.retry).not.toHaveBeenCalled();
    expect(job.remove).not.toHaveBeenCalled();
    expect(events.publish).not.toHaveBeenCalled();
    // A pending job does not use up the repair budget.
    expect(redis.multi).not.toHaveBeenCalled();
  });

  it('removes a completed job that left no notice, then publishes again', async () => {
    const job = fakeJob('completed');
    const { service, events } = setup(job);
    expect(await service.repairOne(EVENT)).toBe('republished');
    expect(job.remove).toHaveBeenCalled();
    expect(events.publish).toHaveBeenCalledWith(EVENT);
    const [removedAt] = job.remove.mock.invocationCallOrder;
    const [publishedAt] = events.publish.mock.invocationCallOrder;
    expect(removedAt).toBeLessThan(publishedAt ?? 0);
  });

  it(`gives up after ${MAX_REPAIRS_PER_EVENT} repairs of the same event`, async () => {
    const job = fakeJob('failed');
    const { service, expire } = setup(job);
    for (let i = 0; i < MAX_REPAIRS_PER_EVENT; i++) {
      expect(await service.repairOne(EVENT)).toBe('retried');
    }
    expect(await service.repairOne(EVENT)).toBe('gave-up');
    expect(job.retry).toHaveBeenCalledTimes(MAX_REPAIRS_PER_EVENT);
    // TTL set in the same MULTI, only if the key has none yet.
    expect(expire).toHaveBeenCalledWith(expect.any(String), 48 * 3600, 'NX');
  });

  it('repair() counts only events it acted on and survives one broken job', async () => {
    const broken = fakeJob('failed');
    broken.retry.mockRejectedValueOnce(new Error('redis down'));
    const { service } = setup(broken, { confirmed: ['appt1', 'appt2'] });
    // appt1 throws, appt2 (same fake job) is retried.
    expect(await service.repair()).toBe(1);
  });
});
