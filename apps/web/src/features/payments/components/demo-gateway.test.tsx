import { screen } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test-utils';
import { DemoGateway } from './demo-gateway';

const api = vi.hoisted(() => ({ simulateDemo: vi.fn() }));
vi.mock('../api/payments-api', async (orig) => ({
  ...(await orig<object>()),
  paymentsApi: api,
}));
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const SIG = 'a'.repeat(64);
const props = {
  txnRef: 'MBMJ3K2Q1A7XK2P9QZ4RT8C3VB',
  amount: '250000',
  expiresAt: '2026-12-11T03:10:00.000Z',
  sig: SIG,
};

describe('DemoGateway', () => {
  beforeEach(() => {
    api.simulateDemo.mockReset();
    push.mockReset();
  });

  it('shows the amount, reference and demo note', () => {
    renderWithQuery(<DemoGateway {...props} />);
    expect(screen.getByText('Cổng mô phỏng, chỉ dùng khi demo')).toBeInTheDocument();
    expect(screen.getByText(props.txnRef)).toBeInTheDocument();
    expect(screen.getByText(/250\.000/)).toBeInTheDocument();
  });

  it.each([
    ['Thanh toán thành công', 'SUCCESS'],
    ['Thất bại', 'FAILED'],
    ['Huỷ', 'CANCELLED'],
  ])('"%s" simulates %s and follows the returned URL', async (label, outcome) => {
    const returnUrl = '/booking/result?provider=DEMO&paymentId=pay_1';
    api.simulateDemo.mockResolvedValue({ returnUrl });
    const user = userEventLib.setup();
    renderWithQuery(<DemoGateway {...props} />);
    await user.click(screen.getByRole('button', { name: label }));
    expect(api.simulateDemo).toHaveBeenCalledWith({ txnRef: props.txnRef, outcome, sig: SIG });
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith(returnUrl));
  });

  it('never follows a returned URL outside the result page', async () => {
    api.simulateDemo.mockResolvedValue({ returnUrl: 'https://evil.example/booking/result?x=1' });
    const user = userEventLib.setup();
    renderWithQuery(<DemoGateway {...props} />);
    await user.click(screen.getByRole('button', { name: 'Thanh toán thành công' }));
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/me/appointments'));
  });

  it('shows the API error and lets the user try again', async () => {
    api.simulateDemo.mockRejectedValue(new Error('boom'));
    const user = userEventLib.setup();
    renderWithQuery(<DemoGateway {...props} />);
    await user.click(screen.getByRole('button', { name: 'Thất bại' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thất bại' })).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });

  it('a malformed link shows an error and no buttons', () => {
    renderWithQuery(<DemoGateway {...props} sig="nope" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Liên kết thanh toán không hợp lệ');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
