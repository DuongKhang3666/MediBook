import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test-utils';
import { returnSourceFrom } from '../hooks/use-payment-result';
import { PaymentResult } from './payment-result';

const api = vi.hoisted(() => ({ verifyVnpayReturn: vi.fn(), get: vi.fn() }));
vi.mock('../api/payments-api', async (orig) => ({ ...(await orig<object>()), paymentsApi: api }));
const socket = vi.hoisted(() => ({ on: vi.fn(), off: vi.fn() }));
vi.mock('@/lib/socket', () => ({ getNotificationsSocket: () => socket }));

const payment = (status: string) => ({
  id: 'p1',
  appointmentId: 'a1',
  provider: 'VNPAY',
  status,
  amount: 200000,
  paidAt: null,
  failureReason: null,
  createdAt: '2026-12-11T03:00:00.000Z',
});

describe('returnSourceFrom', () => {
  it('recognises a VNPay return only with a signature, else a paymentId, else invalid', () => {
    expect(returnSourceFrom('?vnp_TxnRef=X&vnp_SecureHash=abc&vnp_ResponseCode=00')).toEqual({
      kind: 'vnpay',
      rawQuery: 'vnp_TxnRef=X&vnp_SecureHash=abc&vnp_ResponseCode=00',
    });
    expect(returnSourceFrom('?vnp_TxnRef=X&vnp_ResponseCode=00')).toEqual({ kind: 'invalid' });
    expect(
      returnSourceFrom('?partnerCode=MOMO&orderId=MB1&resultCode=0&signature=ab&amount=200000'),
    ).toEqual({
      kind: 'momo',
      rawQuery: 'partnerCode=MOMO&orderId=MB1&resultCode=0&signature=ab&amount=200000',
    });
    expect(returnSourceFrom('?paymentId=p1')).toEqual({ kind: 'payment', paymentId: 'p1' });
    expect(returnSourceFrom('?paymentId=../../x')).toEqual({ kind: 'invalid' });
  });
});

describe('PaymentResult', () => {
  beforeEach(() => {
    api.verifyVnpayReturn.mockReset();
    // A forged "success" code in the URL must not matter: only the API's answer counts.
    window.history.replaceState(
      null,
      '',
      '/booking/result?vnp_TxnRef=T1&vnp_ResponseCode=00&vnp_SecureHash=f',
    );
  });

  it('shows success only when the API says SUCCEEDED', async () => {
    api.verifyVnpayReturn.mockResolvedValue(payment('SUCCEEDED'));
    renderWithQuery(<PaymentResult />);
    expect(await screen.findByText('Thanh toán thành công')).toBeInTheDocument();
    expect(api.verifyVnpayReturn).toHaveBeenCalledWith(
      'vnp_TxnRef=T1&vnp_ResponseCode=00&vnp_SecureHash=f',
    );
  });

  it('keeps waiting while the IPN has not arrived, despite a success code in the URL', async () => {
    api.verifyVnpayReturn.mockResolvedValue(payment('PENDING'));
    renderWithQuery(<PaymentResult />);
    expect(await screen.findByText(/Đang chờ xác nhận/)).toBeInTheDocument();
    expect(screen.queryByText('Thanh toán thành công')).toBeNull();
    expect(socket.on).toHaveBeenCalledWith('payment:updated', expect.any(Function));
  });

  it('does not tell a double payer the booking was lost', async () => {
    api.verifyVnpayReturn.mockResolvedValue({
      ...payment('REFUND_PENDING'),
      failureReason: 'DUPLICATE_PAYMENT',
    });
    renderWithQuery(<PaymentResult />);
    expect(await screen.findByText('Lịch hẹn đã được thanh toán trước đó')).toBeInTheDocument();
    expect(screen.queryByText('Khung giờ không còn trống')).toBeNull();
  });

  it('explains a refund when the slot was lost', async () => {
    api.verifyVnpayReturn.mockResolvedValue(payment('REFUND_PENDING'));
    renderWithQuery(<PaymentResult />);
    expect(await screen.findByText('Khung giờ không còn trống')).toBeInTheDocument();
  });
});
