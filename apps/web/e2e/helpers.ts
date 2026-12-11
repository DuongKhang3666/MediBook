import { createHmac, randomUUID } from 'node:crypto';
import { type APIRequestContext, expect, type Page } from '@playwright/test';
import { E2E } from './env';

export const PASSWORD = 'E2e-Playwright-123';
const TZ = 'Asia/Ho_Chi_Minh';

export interface Patient {
  email: string;
  token: string;
}

/** A throwaway patient (local test database only). */
export async function registerPatient(request: APIRequestContext): Promise<Patient> {
  const email = `pw-${randomUUID().slice(0, 8)}@e2e.medibook.test`;
  const res = await request.post(`${E2E.apiUrl}/api/v1/auth/register`, {
    data: { email, password: PASSWORD, fullName: 'Bệnh Nhân Playwright' },
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()) as { data: { accessToken: string } };
  return { email, token: body.data.accessToken };
}

export async function login(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mật khẩu').fill(PASSWORD);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

export function clinicTime(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

interface SlotView {
  id: string;
  startAt: string;
  status: string;
}

/**
 * A doctor and a slot the doctor page shows without clicking: the page opens on the first day
 * with availability, so the slot is taken from that day, at least an hour ahead.
 */
export async function findOpenSlot(
  request: APIRequestContext,
): Promise<{ doctorId: string; slot: SlotView }> {
  // On a fresh database the worker generates slots right after start-up: wait for them.
  const deadline = Date.now() + 60_000;
  for (;;) {
    const found = await tryFindOpenSlot(request);
    if (found) return found;
    if (Date.now() > deadline) {
      throw new Error('No doctor has an open slot: run the seed and the slot generation first');
    }
    await new Promise((r) => setTimeout(r, 2_000));
  }
}

async function tryFindOpenSlot(
  request: APIRequestContext,
): Promise<{ doctorId: string; slot: SlotView } | null> {
  const doctors = await request.get(`${E2E.apiUrl}/api/v1/doctors?pageSize=50`);
  const list = ((await doctors.json()) as { data: { id: string }[] }).data;
  const month = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()).slice(0, 7);
  for (const d of list) {
    const av = await request.get(
      `${E2E.apiUrl}/api/v1/doctors/${d.id}/availability?month=${month}`,
    );
    if (!av.ok()) continue;
    const day = ((await av.json()) as { data: { days: { date: string }[] } }).data.days[0];
    if (!day) continue;
    const slots = await request.get(`${E2E.apiUrl}/api/v1/doctors/${d.id}/slots?date=${day.date}`);
    const views = ((await slots.json()) as { data: { slots: SlotView[] } }).data.slots;
    const slot = views.find(
      (s) => s.status === 'AVAILABLE' && new Date(s.startAt).getTime() > Date.now() + 3_600_000,
    );
    if (slot) return { doctorId: d.id, slot };
  }
  return null;
}

/** VNPay HMAC-SHA512 over sorted, form-encoded params (same rules as the API adapter). */
export function signVnp(params: Record<string, string>): string {
  const enc = (v: string) => encodeURIComponent(v).replace(/%20/g, '+');
  const data = Object.keys(params)
    .sort()
    .map((k) => `${enc(k)}=${enc(params[k]!)}`)
    .join('&');
  const hash = createHmac('sha512', E2E.vnpay.hashSecret).update(data, 'utf8').digest('hex');
  return `${data}&vnp_SecureHashType=HmacSHA512&vnp_SecureHash=${hash}`;
}

export function vnpDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}${get('month')}${get('day')}${get('hour')}${get('minute')}${get('second')}`;
}
