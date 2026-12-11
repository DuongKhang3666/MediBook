/**
 * Prepares the e2e database: creates it if missing, applies pending migrations and runs the
 * (idempotent) seed, since e2e signs in with the seeded accounts. Then clears the e2e Redis
 * index so stale holds, rate limits and BullMQ jobs from an earlier run do not leak in.
 * Run once after cloning and after adding a migration:
 *
 *   pnpm --filter api test:e2e:prepare
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const Redis = require('ioredis');
const { resolveE2eUrls } = require('./e2e-env');

function prisma(args, env) {
  // One command string (args are fixed literals): a shell is needed to find pnpm.cmd on Windows.
  const result = spawnSync(`pnpm exec prisma ${args.join(' ')}`, {
    cwd: path.resolve(__dirname, '..'),
    env,
    stdio: 'inherit',
    shell: true,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

async function main() {
  const urls = resolveE2eUrls();
  const env = { ...process.env, ...urls };
  const db = new URL(urls.DATABASE_URL);
  const redisUrl = new URL(urls.REDIS_URL);
  console.log(`e2e database: ${db.host}${db.pathname}, redis db: ${redisUrl.pathname}`);

  prisma(['migrate', 'deploy'], env);
  prisma(['db', 'seed'], env);

  // resolveE2eUrls already refused the dev Redis DB, so this only flushes test data.
  const redis = new Redis(urls.REDIS_URL, { maxRetriesPerRequest: 1 });
  try {
    await redis.flushdb();
  } finally {
    redis.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
