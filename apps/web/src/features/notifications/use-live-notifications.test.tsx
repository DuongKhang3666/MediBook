import type { NotificationNewPayload } from '@medibook/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLiveNotifications } from './use-live-notifications';

type Handler = (payload?: unknown) => void;
const fake = vi.hoisted(() => {
  const handlers = new Map<string, Set<(payload?: unknown) => void>>();
  return {
    handlers,
    socket: {
      on: (event: string, fn: (payload?: unknown) => void) => {
        if (!handlers.has(event)) handlers.set(event, new Set());
        handlers.get(event)!.add(fn);
      },
      off: (event: string, fn: (payload?: unknown) => void) => handlers.get(event)?.delete(fn),
    },
  };
});
vi.mock('@/lib/socket', () => ({ getNotificationsSocket: () => fake.socket }));

const receive = (event: string, payload?: unknown) =>
  fake.handlers.get(event)?.forEach((fn: Handler) => fn(payload));

const notification = (data: NotificationNewPayload['data']): NotificationNewPayload => ({
  id: 'n1',
  type: 'APPOINTMENT_CONFIRMED',
  title: 'Lịch hẹn mới',
  body: '…',
  data,
  readAt: null,
  createdAt: new Date().toISOString(),
});

function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useLiveNotifications(), { wrapper });
  const keys = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
  return { hook, invalidate, keys };
}

describe('useLiveNotifications', () => {
  beforeEach(() => fake.handlers.clear());

  it('refreshes the doctor day and appointment lists on an appointment notification', () => {
    const { hook, keys } = setup();
    act(() => receive('notification:new', notification({ appointmentId: 'a1' })));
    expect(keys()).toEqual(['notifications', 'doctor-appointments', 'appointments']);
    expect(hook.result.current?.id).toBe('n1');
  });

  it('only refreshes notifications for other notifications', () => {
    const { keys } = setup();
    act(() => receive('notification:new', notification(null)));
    expect(keys()).toEqual(['notifications']);
  });

  it('refreshes everything after a reconnect and stops listening on unmount', () => {
    const { hook, keys } = setup();
    act(() => receive('connect'));
    expect(keys()).toEqual(['notifications', 'doctor-appointments', 'appointments']);
    hook.unmount();
    expect([...fake.handlers.values()].every((s) => s.size === 0)).toBe(true);
  });
});
