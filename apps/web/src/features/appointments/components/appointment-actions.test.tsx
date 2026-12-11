import type { Appointment } from '@medibook/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test-utils';
import { AppointmentActions } from './appointment-actions';

const api = vi.hoisted(() => ({ cancel: vi.fn(), review: vi.fn() }));
vi.mock('../api/appointments-api', async (orig) => ({
  ...(await orig<object>()),
  appointmentsApi: api,
}));

const base: Appointment = {
  id: 'a1',
  code: 'MB123',
  status: 'CONFIRMED',
  slotId: 's1',
  startAt: '2026-12-20T02:00:00.000Z',
  endAt: '2026-12-20T02:30:00.000Z',
  doctor: { id: 'd1', fullName: 'Nguyễn An', title: 'BS', avatarUrl: null, specialtyName: 'Nội' },
  priceAtBooking: 300_000,
  reason: null,
  holdExpiresAt: null,
  confirmedAt: '2026-12-11T00:00:00.000Z',
  cancelledAt: null,
  cancelReason: null,
  checkedInAt: null,
  completedAt: null,
  doctorNotes: null,
  cancellation: { allowed: true, refundAmount: 300_000 },
  canReview: false,
  createdAt: '2026-12-11T00:00:00.000Z',
};

beforeEach(() => vi.clearAllMocks());

describe('AppointmentActions', () => {
  it('shows the refund amount and sends the reason when cancelling', async () => {
    api.cancel.mockResolvedValue({ appointment: base, refundAmount: 300_000 });
    renderWithQuery(<AppointmentActions appt={base} />);
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ lịch' }));
    expect(screen.getByText(/Bạn sẽ được hoàn/)).toHaveTextContent('300.000');
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }));
    expect(await screen.findByText(/ít nhất 3 ký tự/)).toBeInTheDocument();
    expect(api.cancel).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), {
      target: { value: 'Bận việc đột xuất' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }));
    await waitFor(() =>
      expect(api.cancel).toHaveBeenCalledWith('a1', {
        reason: 'Bận việc đột xuất',
        expectedRefundAmount: 300_000,
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('đang được hoàn');
  });

  it('warns that a late cancellation is not refunded', () => {
    renderWithQuery(
      <AppointmentActions appt={{ ...base, cancellation: { allowed: true, refundAmount: 0 } }} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ lịch' }));
    expect(screen.getByText(/không được hoàn lại/)).toBeInTheDocument();
  });

  it('requires a star rating before sending a review', async () => {
    api.review.mockResolvedValue({});
    renderWithQuery(
      <AppointmentActions
        appt={{ ...base, status: 'COMPLETED', cancellation: null, canReview: true }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Đánh giá bác sĩ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đánh giá' }));
    expect(await screen.findByText(/chọn số sao/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('4 sao'));
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đánh giá' }));
    await waitFor(() => expect(api.review).toHaveBeenCalledWith('a1', { rating: 4 }));
  });

  it('renders nothing when no action applies', () => {
    const { container } = renderWithQuery(
      <AppointmentActions appt={{ ...base, cancellation: null }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
