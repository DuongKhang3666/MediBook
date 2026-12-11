import { screen, within } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test-utils';
import { DoctorSlots } from './doctor-slots';

const api = vi.hoisted(() => ({ availability: vi.fn(), slots: vi.fn() }));
const auth = vi.hoisted(() => ({
  status: 'unauthenticated' as string,
  user: null as null | { role: string },
}));
vi.mock('@/features/auth/auth-provider', () => ({ useAuth: () => auth }));
// Realtime is covered by use-slot-socket.test; here the room is joined immediately.
vi.mock('@/features/booking/hooks/use-slot-socket', () => ({
  useSlotSocket: () => ({ ready: true, connected: true }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/doctors/d1',
}));
vi.mock('../api/catalog-api', async (orig) => ({
  ...(await orig<object>()),
  catalogApi: api,
}));

const slot = (id: string, startAt: string, status = 'AVAILABLE') => ({
  id,
  startAt,
  endAt: startAt,
  status,
  heldByMe: false,
});

describe('DoctorSlots', () => {
  beforeEach(() => {
    api.availability.mockReset().mockResolvedValue({
      month: '2026-12',
      days: [
        { date: '2026-12-15', availableCount: 3 },
        { date: '2026-12-16', availableCount: 1 },
      ],
    });
    api.slots.mockReset().mockImplementation(async (_id: string, date: string) => ({
      date,
      timezone: 'Asia/Ho_Chi_Minh',
      serverNow: new Date().toISOString(),
      slots:
        date === '2026-12-15'
          ? [
              // 08:00 and 14:00 Vietnam time.
              slot('a', '2026-12-15T01:00:00.000Z'),
              slot('b', '2026-12-15T07:00:00.000Z', 'BOOKED'),
            ]
          : [slot('c', '2026-12-16T02:00:00.000Z')],
    }));
  });

  it('opens the first available day and groups slots by clinic-local morning/afternoon', async () => {
    renderWithQuery(<DoctorSlots doctorId="d1" fee={200000} />);
    const morning = (await screen.findByText('Buổi sáng')).parentElement!;
    expect(within(morning).getByRole('button', { name: '08:00, còn trống' })).toBeInTheDocument();
    const afternoon = screen.getByText('Buổi chiều').parentElement!;
    expect(within(afternoon).getByLabelText('14:00, đã được đặt')).toBeInTheDocument();
    expect(api.slots).toHaveBeenCalledWith('d1', '2026-12-15');
  });

  it('switches day', async () => {
    const user = userEventLib.setup();
    renderWithQuery(<DoctorSlots doctorId="d1" fee={200000} />);
    await user.click(await screen.findByRole('radio', { name: /16\/12/ }));
    expect(await screen.findByLabelText('09:00, còn trống')).toBeInTheDocument();
  });

  it('shows an empty state when the month has no free days', async () => {
    api.availability.mockResolvedValue({ month: '2026-12', days: [] });
    renderWithQuery(<DoctorSlots doctorId="d1" fee={200000} />);
    expect(await screen.findByText(/Không còn ngày trống/)).toBeInTheDocument();
    expect(api.slots).not.toHaveBeenCalled();
  });

  it('selecting a free slot asks guests to sign in and come back', async () => {
    const user = userEventLib.setup();
    renderWithQuery(<DoctorSlots doctorId="d1" fee={200000} />);
    await user.click(await screen.findByRole('button', { name: '08:00, còn trống' }));
    expect(screen.getByRole('link', { name: 'Đăng nhập để đặt lịch' })).toHaveAttribute(
      'href',
      `/login?next=${encodeURIComponent('/doctors/d1')}`,
    );
    // Booked slots are not buttons.
    expect(screen.queryByRole('button', { name: /14:00/ })).toBeNull();
  });
});
