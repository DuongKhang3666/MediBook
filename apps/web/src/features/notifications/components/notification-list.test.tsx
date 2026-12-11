import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test-utils';
import { NotificationBell } from './notification-bell';
import { NotificationList } from './notification-list';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  unreadCount: vi.fn(),
  markRead: vi.fn(),
  markAllRead: vi.fn(),
}));
vi.mock('../api', async (orig) => ({ ...(await orig<object>()), notificationsApi: api }));
const socket = vi.hoisted(() => ({
  handlers: new Map<string, (p: unknown) => void>(),
  on: vi.fn(),
  off: vi.fn(),
}));
vi.mock('@/lib/socket', () => ({ getNotificationsSocket: () => socket }));

const n = (id: string, readAt: string | null) => ({
  id,
  type: 'APPOINTMENT_CONFIRMED',
  title: `Tiêu đề ${id}`,
  body: 'Nội dung',
  data: { appointmentId: 'a1' },
  readAt,
  createdAt: '2026-12-11T03:00:00.000Z',
});

beforeEach(() => {
  vi.clearAllMocks();
  socket.on.mockImplementation((ev: string, fn: (p: unknown) => void) =>
    socket.handlers.set(ev, fn),
  );
});

describe('NotificationList', () => {
  it('lists notifications, links to the appointment and marks one read on open', async () => {
    api.list.mockResolvedValue({
      data: [n('n1', null), n('n2', '2026-12-11T04:00:00Z')],
      meta: { page: 1, pageSize: 20, total: 2 },
    });
    api.markRead.mockResolvedValue(n('n1', '2026-12-11T05:00:00Z'));
    renderWithQuery(<NotificationList linkFor={(x) => `/me/booking/${x.data?.appointmentId}`} />);
    const first = await screen.findByText('Tiêu đề n1');
    expect(screen.getByText('(chưa đọc)')).toBeInTheDocument();
    fireEvent.click(first);
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith('n1'));
    expect(first.closest('a')).toHaveAttribute('href', '/me/booking/a1');
  });

  it('filters unread and marks all read', async () => {
    api.list.mockResolvedValue({ data: [], meta: { page: 1, pageSize: 20, total: 0 } });
    api.markAllRead.mockResolvedValue(undefined);
    renderWithQuery(<NotificationList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chưa đọc' }));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ unread: true, page: 1 }));
    expect(await screen.findByText('Không có thông báo chưa đọc.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu tất cả đã đọc' }));
    await waitFor(() => expect(api.markAllRead).toHaveBeenCalled());
  });
});

describe('NotificationBell', () => {
  it('shows the unread count and refreshes when a notification arrives', async () => {
    api.unreadCount.mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    renderWithQuery(<NotificationBell href="/me/notifications" />);
    expect(await screen.findByRole('link', { name: 'Thông báo, 2 chưa đọc' })).toBeInTheDocument();
    socket.handlers.get('notification:new')?.(n('n9', null));
    expect(await screen.findByRole('link', { name: 'Thông báo, 3 chưa đọc' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Thông báo mới: Tiêu đề n9');
  });
});
