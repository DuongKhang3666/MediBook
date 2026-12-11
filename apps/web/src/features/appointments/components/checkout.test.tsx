import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerClock, syncFromServerNow } from '@/lib/server-clock';
import { renderWithQuery } from '@/test-utils';
import { Checkout } from './checkout';

const api = vi.hoisted(() => ({ get: vi.fn(), releaseHold: vi.fn() }));
vi.mock('../api/appointments-api', async (orig) => ({
  ...(await orig<object>()),
  appointmentsApi: api,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const NOW = new Date('2026-12-11T03:00:00.000Z');
const appointment = (overrides: object = {}) => ({
  id: 'a1',
  code: 'MBK7P2QX9R',
  status: 'PENDING_PAYMENT',
  slotId: 's1',
  startAt: '2026-12-12T01:00:00.000Z',
  endAt: '2026-12-12T01:30:00.000Z',
  doctor: {
    id: 'd1',
    fullName: 'Nguyễn Minh Anh',
    title: 'ThS. BS',
    avatarUrl: null,
    specialtyName: 'Nội tổng quát',
  },
  priceAtBooking: 200000,
  reason: null,
  holdExpiresAt: new Date(NOW.getTime() + 10 * 60_000).toISOString(),
  confirmedAt: null,
  cancelledAt: null,
  cancelReason: null,
  createdAt: NOW.toISOString(),
  ...overrides,
});

describe('Checkout', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Device clock is 3 minutes slow; the server clock must win.
    vi.setSystemTime(new Date(NOW.getTime() - 3 * 60_000));
    syncFromServerNow(NOW.toISOString());
    api.get.mockReset().mockResolvedValue(appointment());
  });
  afterEach(() => {
    vi.useRealTimers();
    resetServerClock();
  });

  it('counts down from the server clock, not the device clock', async () => {
    renderWithQuery(<Checkout appointmentId="a1" />);
    expect(await screen.findByRole('timer')).toHaveTextContent('10:00');
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('08:59');
  });

  it('switches to the expired state when time runs out', async () => {
    renderWithQuery(<Checkout appointmentId="a1" />);
    await screen.findByRole('timer');
    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000 + 1000);
    });
    expect(screen.getByText(/hết thời gian giữ chỗ/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chọn lại khung giờ' })).toHaveAttribute(
      'href',
      '/doctors/d1',
    );
  });
});
