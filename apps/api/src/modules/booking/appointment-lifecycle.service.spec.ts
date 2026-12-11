import { Prisma } from '@prisma/client';
import { type PrismaService } from '../../infra/prisma/prisma.service';
import { type RealtimeEmitter } from '../realtime/realtime-emitter';
import { type Clock } from '../slots/clock';
import { AppointmentLifecycleService } from './appointment-lifecycle.service';
import { type HoldSideEffects } from './hold-side-effects';

const NOW = new Date('2026-12-15T02:00:00.000Z');
const SLOT = { id: 's1', doctorId: 'd1', startAt: new Date('2026-12-16T02:00:00.000Z') };

function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: ['slotId'] },
  });
}

/** Fake transaction client recording the order of writes. */
function fakeTx(opts: {
  status?: string;
  slotCount?: number;
  apptCount?: number;
  apptError?: Error;
}) {
  const calls: string[] = [];
  const tx = {
    $queryRaw: jest.fn(() => {
      calls.push('lock');
      return Promise.resolve(opts.status ? [{ status: opts.status, slotId: 's1' }] : []);
    }),
    $executeRawUnsafe: jest.fn((sql: string) => {
      calls.push(sql);
      return Promise.resolve(0);
    }),
    slot: {
      updateMany: jest.fn(() => {
        calls.push('slot');
        return Promise.resolve({ count: opts.slotCount ?? 1 });
      }),
    },
    appointment: {
      updateMany: jest.fn(() => {
        calls.push('appointment');
        if (opts.apptError) return Promise.reject(opts.apptError);
        return Promise.resolve({ count: opts.apptCount ?? 1 });
      }),
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, raw: tx, calls };
}

function makeService(prisma: Partial<Record<string, unknown>> = {}) {
  const effects = {
    afterBooked: jest.fn().mockResolvedValue(undefined),
    afterReleased: jest.fn().mockResolvedValue(undefined),
  };
  const emitter = { appointmentUpdated: jest.fn(), doctorAppointmentNew: jest.fn() };
  const clock = { now: () => new Date(NOW) };
  const service = new AppointmentLifecycleService(
    prisma as unknown as PrismaService,
    clock as Clock,
    effects as unknown as HoldSideEffects,
    emitter as unknown as RealtimeEmitter,
  );
  return { service, effects, emitter };
}

describe('AppointmentLifecycleService.confirmInTx', () => {
  it('books the slot, then confirms the appointment behind a savepoint', async () => {
    const { service } = makeService();
    const { tx, raw, calls } = fakeTx({ status: 'PENDING_PAYMENT' });
    await expect(service.confirmInTx(tx, 'a1')).resolves.toBe('CONFIRMED');
    expect(calls).toEqual([
      'lock',
      'SAVEPOINT confirm_appointment',
      'slot',
      'appointment',
      'RELEASE SAVEPOINT confirm_appointment',
    ]);
    expect(raw.slot.updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'AVAILABLE' },
      data: { status: 'BOOKED', version: { increment: 1 } },
    });
    expect(raw.appointment.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', status: { in: ['PENDING_PAYMENT', 'EXPIRED'] } },
      data: { status: 'CONFIRMED', confirmedAt: NOW, holdExpiresAt: null },
    });
  });

  it('confirms a late payment of an EXPIRED hold when the slot is still free', async () => {
    const { service } = makeService();
    const { tx } = fakeTx({ status: 'EXPIRED' });
    await expect(service.confirmInTx(tx, 'a1')).resolves.toBe('CONFIRMED');
  });

  it.each(['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW'])(
    'is idempotent once the appointment is %s',
    async (status) => {
      const { service } = makeService();
      const { tx, raw } = fakeTx({ status });
      await expect(service.confirmInTx(tx, 'a1')).resolves.toBe('ALREADY_CONFIRMED');
      expect(raw.slot.updateMany).not.toHaveBeenCalled();
      expect(raw.appointment.updateMany).not.toHaveBeenCalled();
    },
  );

  it('returns CONFLICT without writing for a cancelled appointment', async () => {
    const { service } = makeService();
    const { tx, raw } = fakeTx({ status: 'CANCELLED' });
    await expect(service.confirmInTx(tx, 'a1')).resolves.toBe('CONFLICT');
    expect(raw.slot.updateMany).not.toHaveBeenCalled();
  });

  it('returns CONFLICT and rolls back when the slot is no longer AVAILABLE (layer 3)', async () => {
    const { service } = makeService();
    const { tx, raw, calls } = fakeTx({ status: 'PENDING_PAYMENT', slotCount: 0 });
    await expect(service.confirmInTx(tx, 'a1')).resolves.toBe('CONFLICT');
    expect(raw.appointment.updateMany).not.toHaveBeenCalled();
    expect(calls).toContain('ROLLBACK TO SAVEPOINT confirm_appointment');
  });

  it('turns a partial-unique violation into CONFLICT and undoes the slot write', async () => {
    const { service } = makeService();
    const { tx, calls } = fakeTx({ status: 'EXPIRED', apptError: p2002() });
    await expect(service.confirmInTx(tx, 'a1')).resolves.toBe('CONFLICT');
    expect(calls.slice(-1)).toEqual(['ROLLBACK TO SAVEPOINT confirm_appointment']);
  });

  it('aborts the caller transaction on an unexpected error', async () => {
    const { service } = makeService();
    const { tx } = fakeTx({ status: 'PENDING_PAYMENT', apptCount: 0 });
    await expect(service.confirmInTx(tx, 'a1')).rejects.toThrow('changed under lock');
    const missing = fakeTx({});
    await expect(service.confirmInTx(missing.tx, 'a1')).rejects.toThrow('not found');
  });
});

describe('AppointmentLifecycleService.afterConfirmed', () => {
  const row = (status: string) => ({
    status,
    doctorId: 'd1',
    patient: { userId: 'u1' },
    slot: SLOT,
  });

  it('releases the hold, emits slot:booked and notifies patient and doctor', async () => {
    const prisma = { appointment: { findUnique: jest.fn().mockResolvedValue(row('CONFIRMED')) } };
    const { service, effects, emitter } = makeService(prisma);
    await service.afterConfirmed('a1');
    expect(effects.afterBooked).toHaveBeenCalledWith({
      appointmentId: 'a1',
      userId: 'u1',
      slot: SLOT,
    });
    expect(emitter.appointmentUpdated).toHaveBeenCalledWith('u1', {
      appointmentId: 'a1',
      status: 'CONFIRMED',
    });
    expect(emitter.doctorAppointmentNew).toHaveBeenCalledWith('d1', {
      appointmentId: 'a1',
      startAt: SLOT.startAt.toISOString(),
    });
  });

  it('does nothing unless the appointment is CONFIRMED and never throws', async () => {
    const prisma = { appointment: { findUnique: jest.fn().mockResolvedValue(row('CANCELLED')) } };
    const { service, effects } = makeService(prisma);
    await service.afterConfirmed('a1');
    expect(effects.afterBooked).not.toHaveBeenCalled();

    prisma.appointment.findUnique.mockRejectedValueOnce(new Error('db down'));
    await expect(service.afterConfirmed('a1')).resolves.toBeUndefined();
  });
});

describe('AppointmentLifecycleService.expireHold', () => {
  function setup(appt: Record<string, unknown> | null, updated = 1) {
    const order: string[] = [];
    const tx = {
      $queryRaw: jest.fn(() => {
        order.push('lock payments');
        return Promise.resolve([]);
      }),
      appointment: {
        updateMany: jest.fn(() => {
          order.push('appointment');
          return Promise.resolve({ count: updated });
        }),
      },
      payment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      appointment: { findUnique: jest.fn().mockResolvedValue(appt) },
      $transaction: jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    };
    return { ...makeService(prisma), tx, order };
  }
  const pending = (holdExpiresAt: Date) => ({
    status: 'PENDING_PAYMENT',
    holdExpiresAt,
    patient: { userId: 'u1' },
    slot: SLOT,
  });

  it('expires an unpaid hold, expires its pending payments and releases the slot', async () => {
    const { service, tx, effects, order } = setup(pending(new Date(NOW.getTime() - 1000)));
    await expect(service.expireHold('a1')).resolves.toBe('EXPIRED');
    // Global lock order: Payment before Appointment.
    expect(order).toEqual(['lock payments', 'appointment']);
    expect(tx.appointment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'a1', status: 'PENDING_PAYMENT' }),
        data: { status: 'EXPIRED' },
      }),
    );
    expect(tx.payment.updateMany).toHaveBeenCalledWith({
      where: { appointmentId: { in: ['a1'] }, status: 'PENDING' },
      data: { status: 'EXPIRED' },
    });
    expect(effects.afterReleased).toHaveBeenCalledWith(
      { appointmentId: 'a1', userId: 'u1', slot: SLOT },
      'EXPIRED',
    );
  });

  it('is a no-op for confirmed, cancelled or missing appointments', async () => {
    for (const appt of [{ ...pending(NOW), status: 'CONFIRMED' }, null]) {
      const { service, tx, effects } = setup(appt);
      await expect(service.expireHold('a1')).resolves.toBe('NOOP');
      expect(tx.appointment.updateMany).not.toHaveBeenCalled();
      expect(effects.afterReleased).not.toHaveBeenCalled();
    }
  });

  it('does not emit when a concurrent confirmation won the conditional update', async () => {
    const { service, tx, effects } = setup(pending(new Date(NOW.getTime() - 1000)), 0);
    await expect(service.expireHold('a1')).resolves.toBe('NOOP');
    expect(tx.payment.updateMany).not.toHaveBeenCalled();
    expect(effects.afterReleased).not.toHaveBeenCalled();
  });

  it('reports NOT_DUE before holdExpiresAt', async () => {
    const { service, tx } = setup(pending(new Date(NOW.getTime() + 60_000)));
    await expect(service.expireHold('a1')).resolves.toBe('NOT_DUE');
    expect(tx.appointment.updateMany).not.toHaveBeenCalled();
  });
});
