import { expect, test } from '@playwright/test';
import { E2E } from './env';
import { clinicTime, findOpenSlot, login, registerPatient, signVnp, vnpDate } from './helpers';

test('register, book a slot, pay with VNPay (signed IPN) and see the visit confirmed', async ({
  page,
  request,
}) => {
  const patient = await registerPatient(request);
  const { doctorId, slot } = await findOpenSlot(request);
  await login(page, patient.email);

  await page.goto(`/doctors/${doctorId}`);
  await page.getByRole('button', { name: `${clinicTime(slot.startAt)}, còn trống` }).click();
  await page.getByRole('button', { name: 'Giữ chỗ 10 phút' }).click();
  await expect(page).toHaveURL(/\/me\/booking\//);
  const appointmentId = new URL(page.url()).pathname.split('/').pop()!;

  // The browser is sent to VNPay: stop there and keep the signed pay URL.
  let payUrl: URL | null = null;
  await page.route('https://sandbox.vnpayment.vn/**', async (route) => {
    payUrl = new URL(route.request().url());
    await route.fulfill({ contentType: 'text/html', body: '<h1>VNPay sandbox (stub)</h1>' });
  });
  await page.getByRole('radio', { name: /VNPay/ }).check();
  await page.getByRole('button', { name: 'Thanh toán' }).click();
  await expect(page.getByRole('heading', { name: 'VNPay sandbox (stub)' })).toBeVisible();
  const url = payUrl as URL | null;
  expect(url).not.toBeNull();
  const txnRef = url!.searchParams.get('vnp_TxnRef')!;
  const amount = url!.searchParams.get('vnp_Amount')!;

  // What VNPay would send: the IPN changes the state, the return page only displays it.
  const params = {
    vnp_Amount: amount,
    vnp_BankCode: 'NCB',
    vnp_BankTranNo: `VNP${Date.now()}`,
    vnp_CardType: 'ATM',
    vnp_OrderInfo: url!.searchParams.get('vnp_OrderInfo') ?? 'Thanh toan',
    vnp_PayDate: vnpDate(new Date()),
    vnp_ResponseCode: '00',
    vnp_TmnCode: E2E.vnpay.tmnCode,
    vnp_TransactionNo: String(Date.now()).slice(-8),
    vnp_TransactionStatus: '00',
    vnp_TxnRef: txnRef,
  };
  const ipn = await request.get(`${E2E.apiUrl}/api/v1/payments/vnpay/ipn?${signVnp(params)}`);
  expect(await ipn.json()).toMatchObject({ RspCode: '00' });

  await page.goto(`/booking/result?${signVnp(params)}`);
  await expect(page.getByText('Thanh toán thành công')).toBeVisible();

  const appt = await request.get(`${E2E.apiUrl}/api/v1/appointments/${appointmentId}`, {
    headers: { authorization: `Bearer ${patient.token}` },
  });
  expect(((await appt.json()) as { data: { status: string } }).data.status).toBe('CONFIRMED');
  await page.goto('/me/appointments');
  await expect(page.getByText('Đã xác nhận')).toHaveCount(1);
});
