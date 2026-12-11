/**
 * Points the API e2e suite at its own database and Redis index, so a test that fails half-way
 * never leaves rows in the dev/demo data (NEXT_STEPS P2-7).
 *
 * - DATABASE_URL: `E2E_DATABASE_URL` if set, else the dev URL with `_test` appended to the
 *   database name (medibook -> medibook_test).
 * - REDIS_URL: `E2E_REDIS_URL` if set, else the dev URL on logical DB 1 (2 if dev uses 1).
 *   Both are refused if they equal the dev ones (see resolveE2eUrls). Pub/sub channels are
 *   shared by every Redis DB index, so a running `pnpm dev` may still see test socket events;
 *   keys, queues and rate limits are separate.
 *
 * Base values come from the environment (CI) or apps/api/.env (local). Used by setup-env.js
 * (every e2e run) and prepare-db.js (`pnpm --filter api test:e2e:prepare`).
 */
const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

function readDotEnv() {
  const file = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return {};
  return parseEnv(fs.readFileSync(file, 'utf8'));
}

function testDatabaseUrl(base) {
  const url = new URL(base);
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!name) throw new Error('DATABASE_URL has no database name');
  if (!name.endsWith('_test')) url.pathname = `/${encodeURIComponent(`${name}_test`)}`;
  return url.toString();
}

function testRedisUrl(base) {
  const url = new URL(base);
  // DB 1, or the next index if the dev URL already uses 1.
  url.pathname = `/${(Number(url.pathname.replace(/^\//, '')) || 0) === 1 ? 2 : 1}`;
  return url.toString();
}

function dbName(url) {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

/** host:port/index of a Redis URL; an empty path is DB 0. */
function redisTarget(url) {
  const u = new URL(url);
  return `${u.hostname}:${u.port || '6379'}/${Number(u.pathname.replace(/^\//, '')) || 0}`;
}

function pgTarget(url) {
  const u = new URL(url);
  return `${u.hostname}:${u.port || '5432'}/${dbName(url)}`;
}

/**
 * Returns { DATABASE_URL, REDIS_URL } for the e2e suite. Refuses (throws) anything that could
 * touch dev data: a database whose name does not end in `_test`, or the same database / Redis
 * index as the dev URLs.
 */
function resolveE2eUrls(env = process.env) {
  const fromFile = readDotEnv();
  const dbBase = env.DATABASE_URL ?? fromFile.DATABASE_URL;
  const redisBase = env.REDIS_URL ?? fromFile.REDIS_URL;
  if (!env.E2E_DATABASE_URL && !dbBase) {
    throw new Error('Set DATABASE_URL (or E2E_DATABASE_URL) in the environment or apps/api/.env');
  }
  if (!env.E2E_REDIS_URL && !redisBase) {
    throw new Error('Set REDIS_URL (or E2E_REDIS_URL) in the environment or apps/api/.env');
  }
  const urls = {
    DATABASE_URL: env.E2E_DATABASE_URL ?? testDatabaseUrl(dbBase),
    REDIS_URL: env.E2E_REDIS_URL ?? testRedisUrl(redisBase),
  };
  if (!dbName(urls.DATABASE_URL).endsWith('_test')) {
    throw new Error('The e2e database name must end in "_test"');
  }
  if (dbBase && pgTarget(dbBase) === pgTarget(urls.DATABASE_URL)) {
    throw new Error('The e2e database is the dev database (DATABASE_URL): refusing to run');
  }
  if (redisBase && redisTarget(redisBase) === redisTarget(urls.REDIS_URL)) {
    throw new Error(
      'The e2e Redis DB is the dev one (REDIS_URL): set E2E_REDIS_URL to another DB index',
    );
  }
  return urls;
}

module.exports = { resolveE2eUrls, testDatabaseUrl, testRedisUrl };
