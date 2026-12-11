import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { setupApp } from './app.setup';
import { AppConfigService } from './config/app-config.service';
import { setupBullBoard } from './infra/queue/bull-board';

async function bootstrap(): Promise<void> {
  // rawBody: Stripe webhook signatures are verified on the exact request bytes (req.rawBody);
  // JSON parsing is unchanged for every other route.
  const app = await NestFactory.create(AppModule, { rawBody: true, bufferLogs: true });
  app.useLogger(app.get(PinoLogger));
  setupApp(app);
  setupBullBoard(app);
  const port = app.get(AppConfigService).get('PORT');
  await app.listen(port);
  Logger.log(`API listening on http://localhost:${port}/api/v1 (docs: /api/docs)`, 'Bootstrap');
}

void bootstrap();
