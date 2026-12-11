import { type INestApplication } from '@nestjs/common';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { requestIdMiddleware } from './common/middleware/request-id.middleware';
import { AppConfigService } from './config/app-config.service';
import { setupRealtime } from './modules/realtime/redis-io.adapter';

/** Shared HTTP setup used by main.ts and e2e tests. */
export function setupApp(app: INestApplication): void {
  const config = app.get(AppConfigService);

  // Behind the Next.js rewrite proxy the client IP arrives in X-Forwarded-For.
  (app as NestExpressApplication).set('trust proxy', parseTrustProxy(config.get('TRUST_PROXY')));
  app.setGlobalPrefix('api/v1');
  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: config.get('APP_URL'), credentials: true });
  app.enableShutdownHooks();
  // Socket.IO gateways share the HTTP server; events fan out through Redis (SYSTEM_DESIGN 7.3).
  setupRealtime(app);

  if (config.get('NODE_ENV') !== 'production') {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('MediBook API').setVersion('1.0').addBearerAuth().build(),
    );
    SwaggerModule.setup('api/docs', app, cleanupOpenApiDoc(doc));
  }
}

function parseTrustProxy(value: string): boolean | number | string {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return /^\d+$/.test(value) ? Number(value) : value;
}
