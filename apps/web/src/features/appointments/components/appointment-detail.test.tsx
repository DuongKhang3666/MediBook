import type { AppointmentDetail } from '@medibook/shared';
import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test-utils';
import { AppointmentDetailView } from './appointment-detail';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/appointments-api', async (orig) => ({
  ...(await orig<object>()),
  appointmentsApi: api,
}));
const ics = vi.hoisted(() => ({ downloadIcs: vi.fn() }));
vi.mock('@/lib/ics', () => ics);

const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

const base: AppointmentDetail = {
  id: 'a1',
  code: 'MB123',
  status: 'CONFIRMED',
  slotId: 's1',
  startAt: inDays(3),
  endAt: inDays(3.02),
  doctor: { id: 'd1', fullName: 'Nguyễn An', title: 'BS', avatarUrl: null, specialtyName: 'Nội' },
  priceAtBooking: 300_000,
  reason: 'Đau đầu',
  holdExpiresAt: null,
  confirmedAt: inDays(-1),
  cancelledAt: null,
  cancelReason: null,
  checkedInAt: null,
  completedAt: null,
  doctorNotes: null,
  cancellation: { allowed: true, refundAmount: 300_000 },
  canReview: false,
  createdAt: inDays(-1),
  payment: {
    id: 'p1',
    provider: 'DEMO',
    status: 'SUCCEEDED',
    amount: 300_000,
    refundedAmount: 0,
    paidAt: inDays(-1),
    failureReason: null,
  },
};

beforeEach(() => vi.clearAllMocks());

describe('AppointmentDetailView', () => {
  it('shows doctor, payment, history, cancel action and a calendar file', async () => {
    api.get.mockResolvedValue(base);
    renderWithQuery(<AppointmentDetailView appointmentId="a1" />);
    expect(await screen.findByRole('link', { name: 'BS Nguyễn An' })).toHaveAttribute(
      'href',
      '/doctors/d1',
    );
    expect(screen.getByText('MB123')).toBeInTheDocument();
    expect(screen.getByText('Cổng DEMO (mô phỏng)')).toBeInTheDocument();
    expect(screen.getByText('Đã thanh toán')).toBeInTheDocument();
    expect(screen.getByText('Xác nhận lịch hẹn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Huỷ lịch' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào lịch (.ics)' }));
    expect(ics.downloadIcs).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'a1@medibook', summary: 'Khám bệnh với BS Nguyễn An' }),
      'medibook-MB123.ics',
    );
  });

  it('explains a late cancellation without refund and shows the reason', async () => {
    api.get.mockResolvedValue({
      ...base,
      status: 'CANCELLED',
      cancelledAt: inDays(-0.5),
      cancelReason: 'Bận việc',
      cancellation: null,
      payment: { ...base.payment!, failureReason: 'CANCELLED_LATE_NO_REFUND' },
    });
    renderWithQuery(<AppointmentDetailView appointmentId="a1" />);
    expect(await screen.findByText(/không được hoàn lại/)).toBeInTheDocument();
    expect(screen.getByText('Lý do: Bận việc')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Thêm vào lịch/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Huỷ lịch' })).not.toBeInTheDocument();
  });

  it('sends an unpaid hold back to checkout', async () => {
    api.get.mockResolvedValue({
      ...base,
      status: 'PENDING_PAYMENT',
      cancellation: null,
      payment: null,
    });
    renderWithQuery(<AppointmentDetailView appointmentId="a1" />);
    expect(await screen.findByRole('link', { name: 'Tiếp tục thanh toán' })).toHaveAttribute(
      'href',
      '/me/booking/a1',
    );
    expect(screen.getByText('Chưa có giao dịch thanh toán.')).toBeInTheDocument();
  });
});
