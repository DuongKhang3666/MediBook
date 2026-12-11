// Own database and Redis index (medibook_test, Redis DB 1): see e2e-env.js. Set before any
// module reads them; @nestjs/config never overrides a variable that is already set.
// Once per process: after this, DATABASE_URL already is the e2e one and would be refused as "dev".
if (process.env.MEDIBOOK_E2E_ENV !== '1') {
  Object.assign(process.env, require('./e2e-env').resolveE2eUrls(), { MEDIBOOK_E2E_ENV: '1' });
}
// The whole e2e suite comes from 127.0.0.1: lift the global per-IP limit unless a test sets it.
process.env.RATE_LIMIT_PER_MINUTE ??= '1000000';
// Simulated DEMO gateway (payments-demo e2e); other payment suites override DEMO_CONFIG to null.
process.env.PAYMENT_DEMO_ENABLED ??= 'true';
process.env.PAYMENT_DEMO_SECRET ??= 'E2E-ONLY-DEMO-GATEWAY-SECRET-0123456789abcdef';
