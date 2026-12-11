import { expect, test } from '@playwright/test';
import { E2E } from './env';
import { clinicTime, findOpenSlot, login, registerPatient } from './helpers';

test('a hold in one browser greys the slot out in another within a second', async ({
  browser,
  request,
}) => {
  const patient = await registerPatient(request);
  const { doctorId, slot } = await findOpenSlot(request);
  const time = clinicTime(slot.startAt);

  const holder = await browser.newContext();
  const watcher = await browser.newContext();
  const a = await holder.newPage();
  const b = await watcher.newPage();
  try {
    await login(a, patient.email);
    await a.goto(`/doctors/${doctorId}`);
    await b.goto(`/doctors/${doctorId}`);
    // B has joined the day's room once its grid is on screen (it joins before fetching).
    await expect(b.getByRole('button', { name: `${time}, còn trống` })).toBeVisible();

    await a.getByRole('button', { name: `${time}, còn trống` }).click();
    const held = a.waitForResponse(
      (r) => r.url().endsWith('/api/v1/appointments/hold') && r.status() === 201,
    );
    await a.getByRole('button', { name: 'Giữ chỗ 10 phút' }).click();
    const res = await held;
    await expect(b.getByLabel(`${time}, đang có người giữ`)).toBeVisible({ timeout: 1_000 });

    const { data } = (await res.json()) as { data: { appointmentId: string } };
    await request.delete(`${E2E.apiUrl}/api/v1/appointments/${data.appointmentId}/hold`, {
      headers: { authorization: `Bearer ${patient.token}` },
    });
    await expect(b.getByRole('button', { name: `${time}, còn trống` })).toBeVisible();
  } finally {
    await holder.close();
    await watcher.close();
  }
});
