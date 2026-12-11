// The whole e2e suite comes from 127.0.0.1: lift the global per-IP limit unless a test sets it.
process.env.RATE_LIMIT_PER_MINUTE ??= '1000000';
