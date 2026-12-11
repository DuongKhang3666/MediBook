import { timingSafeEqual } from 'node:crypto';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication, Logger } from '@nestjs/common';
import { type Queue } from 'bullmq';
import { type NextFunction, type Request, type Response } from 'express';
import { RateLimiterService } from '../../common/rate-limit/rate-limiter.service';
import { AppConfigService } from '../../config/app-config.service';
import { QueueName } from './queue.constants';

export const BULL_BOARD_PATH = '/api/v1/admin/queues';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Bull Board (SYSTEM_DESIGN 9.2). The SPA keeps the access token in memory, so a plain browser
 * navigation cannot carry it: the board is protected by HTTP Basic auth with its own credentials
 * and is not mounted at all unless BULL_BOARD_PASSWORD is set.
 */
export function setupBullBoard(app: INestApplication): void {
  const config = app.get(AppConfigService);
  const user = config.get('BULL_BOARD_USER');
  const password = config.get('BULL_BOARD_PASSWORD');
  if (!password) return;

  const adapter = new ExpressAdapter();
  adapter.setBasePath(BULL_BOARD_PATH);
  createBullBoard({
    queues: Object.values(QueueName).map(
      (name) => new BullMQAdapter(app.get<Queue>(getQueueToken(name))),
    ),
    serverAdapter: adapter,
  });

  const limiter = app.get(RateLimiterService);
  const MAX_FAILURES = 10;
  const basicAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = `bull-board:${req.ip ?? 'unknown'}`;
    // Checked before the password: once an IP failed 10 times in a minute, even the right
    // password is refused, so 429 tells a guesser nothing.
    const failures = await limiter.peek(key);
    if (failures !== null && failures >= MAX_FAILURES) {
      res.status(429).end();
      return;
    }
    const [scheme, encoded] = (req.headers.authorization ?? '').split(' ');
    const decoded = scheme === 'Basic' && encoded ? Buffer.from(encoded, 'base64').toString() : '';
    // The password may itself contain ':'; only the first one separates the user.
    const sep = decoded.indexOf(':');
    const u = sep >= 0 ? decoded.slice(0, sep) : '';
    const p = sep >= 0 ? decoded.slice(sep + 1) : '';
    if (safeEqual(u, user) && safeEqual(p, password)) {
      // The board's UI needs inline scripts that helmet's default CSP blocks.
      res.removeHeader('Content-Security-Policy');
      next();
      return;
    }
    // Counts failures only (the limit itself is enforced by the peek above).
    await limiter.consumeOrSkip(key, Number.MAX_SAFE_INTEGER, 60);
    res.setHeader('WWW-Authenticate', 'Basic realm="MediBook queues"');
    res.status(401).end();
  };
  app.use(
    BULL_BOARD_PATH,
    (req: Request, res: Response, next: NextFunction) => void basicAuth(req, res, next),
    adapter.getRouter(),
  );
  Logger.log(`Bull Board at ${BULL_BOARD_PATH}`, 'BullBoard');
}
