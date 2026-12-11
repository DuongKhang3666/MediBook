import type { DoctorSlotsResponse, SlotView } from '@medibook/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlotSocket } from './use-slot-socket';

type Handler = (...args: unknown[]) => void;

/** Minimal stand-in for a socket.io-client Socket. */
class FakeSocket {
  connected = false;
  readonly emitted: { event: string; payload: unknown }[] = [];
  private readonly handlers = new Map<string, Set<Handler>>();
  ackWith: unknown = { ok: true };

  on(event: string, fn: Handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(fn);
    return this;
  }
  off(event: string, fn: Handler) {
    this.handlers.get(event)?.delete(fn);
    return this;
  }
  emit(event: string, payload: unknown, ack?: (res: unknown) => void) {
    this.emitted.push({ event, payload });
    ack?.(this.ackWith);
    return this;
  }
  /** Server -> client. */
  receive(event: string, payload?: unknown) {
    this.handlers.get(event)?.forEach((fn) => fn(payload));
  }
  listenerCount() {
    return [...this.handlers.values()].reduce((n, s) => n + s.size, 0);
  }
}

const fake = vi.hoisted(() => ({ socket: null as unknown }));
vi.mock('@/lib/socket', () => ({ getBookingSocket: () => fake.socket }));

const DOCTOR = 'd1';
const DATE = '2026-12-15';
const KEY = ['slots', DOCTOR, DATE];

function slot(id: string, status: SlotView['status'], heldByMe = false): SlotView {
  return { id, startAt: `${DATE}T02:00:00.000Z`, endAt: `${DATE}T02:30:00.000Z`, status, heldByMe };
}

function setup(slots: SlotView[] | null, onRemoteHold = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (slots) {
    queryClient.setQueryData<DoctorSlotsResponse>(KEY, {
      date: DATE,
      timezone: 'Asia/Ho_Chi_Minh',
      serverNow: `${DATE}T00:00:00.000Z`,
      slots,
    });
  }
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = renderHook(
    ({ date }: { date: string }) => useSlotSocket(DOCTOR, date, { onRemoteHold }),
    { wrapper, initialProps: { date: DATE } },
  );
  const statusOf = (id: string) =>
    queryClient.getQueryData<DoctorSlotsResponse>(KEY)?.slots.find((s) => s.id === id);
  return { queryClient, invalidate, hook, statusOf, onRemoteHold };
}

describe('useSlotSocket', () => {
  let socket: FakeSocket;
  beforeEach(() => {
    socket = new FakeSocket();
    fake.socket = socket;
  });
  afterEach(() => vi.useRealTimers());

  it('subscribes on connect and only then reports ready (fetch after join)', () => {
    const { hook, invalidate } = setup(null);
    expect(hook.result.current).toEqual({ ready: false, connected: false });
    expect(socket.emitted).toEqual([]);

    act(() => {
      socket.connected = true;
      socket.receive('connect');
    });
    expect(socket.emitted).toEqual([
      { event: 'booking:subscribe', payload: { doctorId: DOCTOR, date: DATE } },
    ]);
    expect(hook.result.current).toEqual({ ready: true, connected: true });
    // Nothing was fetched before the join, so nothing to refetch.
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('refetches data loaded before the join, and after every reconnect', () => {
    socket.connected = true;
    const { invalidate } = setup([slot('s1', 'AVAILABLE')]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: KEY });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['availability', DOCTOR, '2026-12'] });

    invalidate.mockClear();
    act(() => socket.receive('disconnect'));
    act(() => socket.receive('connect'));
    expect(socket.emitted.filter((e) => e.event === 'booking:subscribe')).toHaveLength(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: KEY });
  });

  it('patches the cached DoctorSlotsResponse from slot events', () => {
    socket.connected = true;
    const { statusOf, onRemoteHold } = setup([
      slot('s1', 'AVAILABLE'),
      slot('s2', 'HELD', true),
      slot('s3', 'AVAILABLE'),
      slot('s4', 'UNAVAILABLE'),
    ]);

    act(() => socket.receive('slot:held', { slotId: 's1', holdExpiresAt: 'x' }));
    expect(statusOf('s1')).toMatchObject({ status: 'HELD', heldByMe: false });
    expect(onRemoteHold).toHaveBeenCalledWith('s1');

    act(() => socket.receive('slot:released', { slotId: 's2' }));
    expect(statusOf('s2')).toMatchObject({ status: 'AVAILABLE', heldByMe: false });

    act(() => socket.receive('slot:booked', { slotId: 's1' }));
    expect(statusOf('s1')?.status).toBe('BOOKED');

    act(() => socket.receive('slot:blocked', { slotIds: ['s3'] }));
    expect(statusOf('s3')?.status).toBe('UNAVAILABLE');

    // A late "held" must not resurrect a booked slot; "released" never opens an UNAVAILABLE one.
    act(() => socket.receive('slot:held', { slotId: 's1', holdExpiresAt: 'x' }));
    expect(statusOf('s1')?.status).toBe('BOOKED');
    act(() => socket.receive('slot:released', { slotId: 's4' }));
    expect(statusOf('s4')?.status).toBe('UNAVAILABLE');
    expect(onRemoteHold).toHaveBeenCalledTimes(1);
  });

  it('refetches instead of reopening a BOOKED slot on slot:released', () => {
    socket.connected = true;
    const { statusOf, invalidate } = setup([slot('s1', 'BOOKED')]);
    invalidate.mockClear();
    act(() => socket.receive('slot:released', { slotId: 's1' }));
    expect(statusOf('s1')?.status).toBe('BOOKED');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: KEY });
  });

  it('refetches on slots:changed for its own day only', () => {
    socket.connected = true;
    const { invalidate } = setup([slot('s1', 'AVAILABLE')]);
    invalidate.mockClear();
    act(() => socket.receive('slots:changed', { doctorId: DOCTOR, date: '2026-12-16' }));
    expect(invalidate).not.toHaveBeenCalled();
    act(() => socket.receive('slots:changed', { doctorId: DOCTOR, date: DATE }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: KEY });
  });

  it('becomes ready after a fallback delay when the socket cannot connect', () => {
    vi.useFakeTimers();
    const { hook } = setup(null);
    expect(hook.result.current.ready).toBe(false);
    act(() => vi.advanceTimersByTime(2_000));
    expect(hook.result.current.ready).toBe(true);
  });

  it('unsubscribes and removes its listeners on unmount and on day change', () => {
    socket.connected = true;
    const { hook } = setup([slot('s1', 'AVAILABLE')]);
    const listeners = socket.listenerCount();
    hook.rerender({ date: '2026-12-16' });
    expect(socket.emitted).toContainEqual({
      event: 'booking:unsubscribe',
      payload: { doctorId: DOCTOR, date: DATE },
    });
    expect(socket.emitted).toContainEqual({
      event: 'booking:subscribe',
      payload: { doctorId: DOCTOR, date: '2026-12-16' },
    });
    expect(socket.listenerCount()).toBe(listeners);
    hook.unmount();
    expect(socket.listenerCount()).toBe(0);
  });
});
