import { z } from 'zod';

const optional = z
  .string()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_URL: z.url(),
  API_PUBLIC_URL: z.url(),
  DATABASE_URL: z.string().startsWith('postgres'),
  REDIS_URL: z.string().startsWith('redis'),
  CLINIC_TIMEZONE: z.string().default('Asia/Ho_Chi_Minh'),
  /** Shown in appointment emails and the calendar file. */
  CLINIC_ADDRESS: z
    .string()
    .min(1)
    .default('Phòng khám MediBook, 123 Nguyễn Huệ, Quận 1, TP. Hồ Chí Minh'),
  /** Patient cancellations at least this many hours before the visit are refunded 100% (2.4). */
  CANCEL_FULL_REFUND_HOURS: z.coerce.number().int().min(0).max(720).default(24),
  BOOKING_HOLD_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  BOOKING_HOLD_GRACE_SECONDS: z.coerce.number().int().nonnegative().default(120),
  BOOKING_MIN_LEAD_MINUTES: z.coerce.number().int().nonnegative().default(30),
  BOOKING_OPEN_DAYS: z.coerce.number().int().positive().default(30),
  RUN_WORKER_IN_API: z.stringbool().default(false),
  // Express "trust proxy" value: which hops may set X-Forwarded-For (rate limits key on req.ip).
  TRUST_PROXY: z.string().default('loopback'),
  // Global per-IP limit (SYSTEM_DESIGN 14); routes with @RateLimit add a per-user limit.
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(100),
  // pino level; unset = info (silent when NODE_ENV=test).
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z
    .string()
    .regex(/^\d+[smhd]?$/, 'Use a duration like 900, 15m, 1h')
    .default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  GOOGLE_CLIENT_ID: optional,

  VNPAY_TMN_CODE: optional,
  VNPAY_HASH_SECRET: optional,
  VNPAY_PAYMENT_URL: z.url().default('https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'),
  VNPAY_API_URL: z.url().default('https://sandbox.vnpayment.vn/merchant_webapi/api/transaction'),
  VNPAY_RETURN_URL: z.url().default('http://localhost:3000/booking/result'),

  MOMO_PARTNER_CODE: optional,
  MOMO_ACCESS_KEY: optional,
  MOMO_SECRET_KEY: optional,
  MOMO_ENDPOINT: z.url().default('https://test-payment.momo.vn'),
  MOMO_REDIRECT_URL: z.url().default('http://localhost:3000/booking/result'),
  // Public URL of POST /api/v1/payments/momo/ipn; MoMo is available only when it is set.
  MOMO_IPN_URL: optional.pipe(z.url().optional()),

  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,

  /** Offline simulated gateway for local demos (NEXT_STEPS P0-2). Refused in production. */
  PAYMENT_DEMO_ENABLED: z.stringbool().default(false),
  /** HMAC-SHA256 key for demo payUrls and callbacks; required (>= 32 chars) when enabled. */
  PAYMENT_DEMO_SECRET: optional.pipe(z.string().min(32).optional()),

  /** Bull Board (/api/v1/admin/queues) is mounted only when a password is set. */
  BULL_BOARD_USER: z.string().default('admin'),
  BULL_BOARD_PASSWORD: optional,
  S3_ENDPOINT: optional,
  /**
   * Browser-facing endpoint used only to sign presigned URLs, when the API reaches storage
   * through an internal host (docker compose: S3_ENDPOINT=http://minio:9000,
   * S3_PUBLIC_ENDPOINT=http://localhost:9000). Empty: URLs are signed against S3_ENDPOINT.
   */
  S3_PUBLIC_ENDPOINT: optional.pipe(z.url().optional()),
  S3_REGION: optional,
  S3_BUCKET: z.string().default('medibook-records'),
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  /** MinIO (dev) needs path-style URLs; AWS S3 and R2 work with the default. */
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  /** Public-read bucket for avatars (same credentials and endpoint as S3_BUCKET). */
  S3_AVATAR_BUCKET: z.string().default('medibook-avatars'),
  /**
   * Browser-facing base URL of the avatar bucket, e.g. http://localhost:9000/medibook-avatars
   * (MinIO) or the bucket's r2.dev / custom domain. Avatar upload is off while it is empty.
   */
  S3_AVATAR_PUBLIC_URL: optional.pipe(z.url().optional()),

  MAIL_FROM: z.string().default('MediBook <no-reply@medibook.local>'),
  RESEND_API_KEY: optional,
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),

  SENTRY_DSN: optional,

  // Only read by prisma/seed.ts.
  SEED_DEMO_PASSWORD: z.string().min(8).optional(),
});

export type Env = z.infer<typeof envSchema>;

/** Fails fast at startup when required variables are missing or malformed. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema
    .refine((e) => !e.PAYMENT_DEMO_ENABLED || e.PAYMENT_DEMO_SECRET !== undefined, {
      path: ['PAYMENT_DEMO_SECRET'],
      message: 'required (>= 32 chars) when PAYMENT_DEMO_ENABLED=true',
    })
    .safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${formatIssues(result.error.issues)}`);
  }
  const problems = productionProblems(raw, result.data);
  if (problems.length > 0) {
    throw new Error(
      `Invalid environment variables:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    );
  }
  return result.data;
}

function formatIssues(issues: z.core.$ZodIssue[]): string {
  return issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
}

/**
 * Settings whose dev defaults are unsafe in production. TRUST_PROXY decides which
 * X-Forwarded-For hops Express believes; rate limits key on req.ip, so it must be
 * set explicitly to the real hop count (e.g. "2" for Vercel rewrite -> Railway edge).
 * "true" trusts every hop and lets clients spoof their IP.
 */
function productionProblems(raw: Record<string, unknown>, env: Env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  if (env.PAYMENT_DEMO_ENABLED) {
    problems.push('PAYMENT_DEMO_ENABLED: the simulated gateway must never run in production');
  }
  const trustProxy = typeof raw.TRUST_PROXY === 'string' ? raw.TRUST_PROXY.trim() : '';
  if (trustProxy === '') {
    problems.push('TRUST_PROXY: required in production (number of proxy hops in front of the API)');
  } else if (trustProxy === 'true') {
    problems.push('TRUST_PROXY: "true" trusts every hop and allows IP spoofing; use a hop count');
  }
  // Bull Board is reachable from the internet through the web rewrite and has no rate limit.
  if (env.BULL_BOARD_PASSWORD !== undefined && env.BULL_BOARD_PASSWORD.length < 16) {
    problems.push('BULL_BOARD_PASSWORD: at least 16 characters in production (or leave it empty)');
  }
  return problems;
}
