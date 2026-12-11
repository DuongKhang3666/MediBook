/** Ports and test-only secrets shared by playwright.config.ts and the specs. */
export const E2E = {
  apiPort: 4100,
  webPort: 3100,
  apiUrl: 'http://localhost:4100',
  webUrl: 'http://localhost:3100',
  /** A fake merchant: only these tests sign IPNs with it; never a real VNPay secret. */
  vnpay: { tmnCode: 'E2ETEST1', hashSecret: 'playwright-e2e-only-not-a-real-vnpay-secret' },
} as const;
