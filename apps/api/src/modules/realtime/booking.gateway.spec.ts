import { MAX_BOOKING_ROOMS_PER_SOCKET } from '@medibook/shared';
import { type Socket } from 'socket.io';
import { BookingGateway } from './booking.gateway';
import { DEFAULT_SOCKET_RATE_LIMITS, type SocketConnectionLimiter } from './socket-rate-limit';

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

function gatewayWith(roomEventsPerSocketPerMinute = 1000) {
  return new BookingGateway({} as SocketConnectionLimiter, {
    ...DEFAULT_SOCKET_RATE_LIMITS,
    roomEventsPerSocketPerMinute,
  });
}

describe('BookingGateway', () => {
  const gateway = gatewayWith();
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

  it('throttles subscribe/unsubscribe per socket: over the limit acks TOO_MANY_REQUESTS, no join', async () => {
    const throttled = gatewayWith(3);
    const { socket, rooms } = fakeSocket();
    const body = (n: number) => ({ doctorId: 'd1', date: day(n) });
    await expect(throttled.subscribe(socket, body(1))).resolves.toEqual({ ok: true });
    await expect(throttled.unsubscribe(socket, body(1))).resolves.toEqual({ ok: true });
    // Invalid payloads count too.
    await expect(throttled.subscribe(socket, 'x')).resolves.toEqual({
      ok: false,
      error: 'VALIDATION_FAILED',
    });
    await expect(throttled.subscribe(socket, body(2))).resolves.toEqual({
      ok: false,
      error: 'TOO_MANY_REQUESTS',
    });
    await expect(throttled.unsubscribe(socket, body(2))).resolves.toEqual({
      ok: false,
      error: 'TOO_MANY_REQUESTS',
    });
    expect(rooms.has('doctor:d1:' + day(2))).toBe(false);
    // The budget is per socket: another socket is unaffected.
    const other = fakeSocket();
    await expect(throttled.subscribe(other.socket, body(2))).resolves.toEqual({ ok: true });
  });

  it('installs the connection limiter as namespace middleware', () => {
    const middleware = jest.fn();
    const limiter = { middleware: jest.fn(() => middleware) };
    const g = new BookingGateway(
      limiter as unknown as SocketConnectionLimiter,
      DEFAULT_SOCKET_RATE_LIMITS,
    );
    const nsp = { name: '/booking', use: jest.fn() };
    g.afterInit(nsp as unknown as Parameters<BookingGateway['afterInit']>[0]);
    expect(limiter.middleware).toHaveBeenCalledWith('/booking');
    expect(nsp.use).toHaveBeenCalledWith(middleware);
  });
});
