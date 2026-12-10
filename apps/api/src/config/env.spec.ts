import { validateEnv } from './env';

const base = {
  APP_URL: 'http://localhost:3000',
  API_PUBLIC_URL: 'http://localhost:4000',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};

describe('validateEnv', () => {
  it('applies defaults and coerces types', () => {
    const env = validateEnv({
      ...base,
      PORT: '4100',
      RUN_WORKER_IN_API: 'true',
      STRIPE_SECRET_KEY: '',
    });
    expect(env.PORT).toBe(4100);
    expect(env.RUN_WORKER_IN_API).toBe(true);
    expect(env.BOOKING_HOLD_TTL_SECONDS).toBe(600);
    expect(env.STRIPE_SECRET_KEY).toBeUndefined();
  });

  it('throws when a required variable is missing', () => {
    const { DATABASE_URL: _omit, ...rest } = base;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('rejects a short JWT secret', () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });
});
