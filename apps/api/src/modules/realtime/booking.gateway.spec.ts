import { MAX_BOOKING_ROOMS_PER_SOCKET } from '@medibook/shared';
import { type Socket } from 'socket.io';
import { BookingGateway } from './booking.gateway';

function fakeSocket() {
  const rooms = new Set<string>(['sid']);
  const socket = {
    id: 'sid',
    rooms,
    join: jest.fn((room: string) => {
      rooms.add(room);
      return Promise.resolve();
    }),
    leave: jest.fn((room: string) => {
      rooms.delete(room);
      return Promise.resolve();
    }),
  };
  return { socket: socket as unknown as Socket, rooms };
}

describe('BookingGateway', () => {
  const gateway = new BookingGateway();
  const day = (n: number) => `2026-12-${String(10 + n).padStart(2, '0')}`;

  it('joins doctor:{doctorId}:{date} and acks', async () => {
    const { socket, rooms } = fakeSocket();
    await expect(
      gateway.subscribe(socket, { doctorId: 'd1', date: '2026-12-15' }),
    ).resolves.toEqual({ ok: true });
    expect(rooms.has('doctor:d1:2026-12-15')).toBe(true);
    await gateway.unsubscribe(socket, { doctorId: 'd1', date: '2026-12-15' });
    expect(rooms.has('doctor:d1:2026-12-15')).toBe(false);
  });

  it('rejects invalid payloads without throwing', async () => {
    const { socket } = fakeSocket();
    for (const body of [undefined, 'x', { doctorId: 'd1', date: '2026-02-30' }, { date: day(1) }]) {
      await expect(gateway.subscribe(socket, body)).resolves.toEqual({
        ok: false,
        error: 'VALIDATION_FAILED',
      });
    }
  });

  it(`caps a socket at ${MAX_BOOKING_ROOMS_PER_SOCKET} rooms; re-subscribing is free`, async () => {
    const { socket } = fakeSocket();
    for (let i = 1; i <= MAX_BOOKING_ROOMS_PER_SOCKET; i++) {
      await expect(gateway.subscribe(socket, { doctorId: 'd1', date: day(i) })).resolves.toEqual({
        ok: true,
      });
    }
    await expect(gateway.subscribe(socket, { doctorId: 'd1', date: day(1) })).resolves.toEqual({
      ok: true,
    });
    await expect(gateway.subscribe(socket, { doctorId: 'd2', date: day(1) })).resolves.toEqual({
      ok: false,
      error: 'TOO_MANY_REQUESTS',
    });
  });
});
