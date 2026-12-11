// The whole e2e suite comes from 127.0.0.1: lift the global per-IP limit unless a test sets it.
process.env.RATE_LIMIT_PER_MINUTE ??= '1000000';
// Simulated DEMO gateway (payments-demo e2e); other payment suites override DEMO_CONFIG to null.
process.env.PAYMENT_DEMO_ENABLED ??= 'true';
process.env.PAYMENT_DEMO_SECRET ??= 'E2E-ONLY-DEMO-GATEWAY-SECRET-0123456789abcdef';
