import { type INestApplication, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import { type Server, type ServerOptions } from 'socket.io';
import { AppConfigService } from '../../config/app-config.service';

/**
 * Socket.IO server for every gateway (SYSTEM_DESIGN 7.3):
 * - `@socket.io/redis-adapter`: events published by any API instance or by the worker
 *   (`@socket.io/redis-emitter`, see RealtimeEmitter) reach sockets on every instance.
 * - `transports: ['websocket']`: no long-polling, hence no sticky sessions behind a balancer.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly redisLogger = new Logger(RedisIoAdapter.name);
  private pub?: Redis;
  private sub?: Redis;

  constructor(
    app: INestApplication,
    private readonly redisUrl: string,
    private readonly corsOrigin: string,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, {
      ...options,
      transports: ['websocket'],
      cors: { origin: this.corsOrigin, credentials: true },
    } as ServerOptions) as Server;
    // Subscriber connections must not share the app's Redis client (SUBSCRIBE mode).
    if (!this.pub || !this.sub) {
      this.pub = this.withErrorLog(new Redis(this.redisUrl, { maxRetriesPerRequest: null }), 'pub');
      this.sub = this.withErrorLog(this.pub.duplicate(), 'sub');
    }
    server.adapter(createAdapter(this.pub, this.sub));
    return server;
  }

  /** ioredis reconnects by itself; without a listener an 'error' event would crash the process. */
  private withErrorLog(client: Redis, role: string): Redis {
    client.on('error', (err: Error) =>
      this.redisLogger.error(`Socket.IO Redis ${role} connection error: ${err.message}`),
    );
    return client;
  }

  override async dispose(): Promise<void> {
    await Promise.allSettled([this.pub?.quit(), this.sub?.quit()]);
    this.pub = undefined;
    this.sub = undefined;
  }
}

/** Installs the Redis-backed Socket.IO adapter. Call before `app.init()` / `app.listen()`. */
export function setupRealtime(app: INestApplication): void {
  const config = app.get(AppConfigService);
  app.useWebSocketAdapter(new RedisIoAdapter(app, config.get('REDIS_URL'), config.get('APP_URL')));
}
