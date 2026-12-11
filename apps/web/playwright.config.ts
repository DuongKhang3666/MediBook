import { defineConfig, devices } from '@playwright/test';
import { E2E } from './e2e/env';

/**
 * Browser E2E (SYSTEM_DESIGN 16). Starts its own API and web on separate ports (4100 / 3100),
 * so it never collides with `pnpm dev`, and gives the API a test-only VNPay merchant whose IPN
 * the tests sign themselves. Postgres, Redis and seed data come from apps/api/.env (or CI env).
 * Locally, build first: `pnpm turbo run build --filter=web --filter=api`.
 */
export default defineConfig({
  testDir: './e2e',
  // Tests pick real slots: run them one by one so two tests never grab the same one.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: E2E.webUrl,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      cwd: '../api',
      command: 'node dist/main.js',
      url: `${E2E.apiUrl}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        PORT: String(E2E.apiPort),
        APP_URL: E2E.webUrl,
        API_PUBLIC_URL: E2E.apiUrl,
        RUN_WORKER_IN_API: 'true',
        RATE_LIMIT_PER_MINUTE: '10000',
        LOG_LEVEL: 'warn',
        VNPAY_TMN_CODE: E2E.vnpay.tmnCode,
        VNPAY_HASH_SECRET: E2E.vnpay.hashSecret,
        VNPAY_RETURN_URL: `${E2E.webUrl}/booking/result`,
      },
    },
    {
      command: `pnpm exec next start --port ${E2E.webPort}`,
      url: E2E.webUrl,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        NEXT_DIST_DIR: '.next-e2e',
        API_INTERNAL_URL: E2E.apiUrl,
      },
    },
  ],
});
