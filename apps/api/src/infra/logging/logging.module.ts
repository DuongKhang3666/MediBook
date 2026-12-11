import { Module } from '@nestjs/common';
import { type IncomingMessage } from 'node:http';
import { LoggerModule } from 'nestjs-pino';
import { REQUEST_ID_HEADER } from '../../common/middleware/request-id.middleware';
import { AppConfigModule } from '../../config/config.module';
import { AppConfigService } from '../../config/app-config.service';

/**
 * Never logged (SYSTEM_DESIGN 14): credentials, cookies, tokens and gateway signatures.
 * Paths follow pino's redact syntax; request bodies are not logged at all.
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["stripe-signature"]',
  'res.headers["set-cookie"]',
  'req.query.token',
  'req.query.vnp_SecureHash',
  'req.query.signature',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.signature',
  '*.vnp_SecureHash',
];

/**
 * pino-pretty is a devDependency: the docker image (profile `full`) runs NODE_ENV=development
 * without it, so pretty output is used only when the package can actually be loaded.
 */
const prettyAvailable = (() => {
  try {
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
})();

/** Structured JSON logs (pretty in development) with the request id of every HTTP request. */
@Module({
  imports: [
    LoggerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const env = config.get('NODE_ENV');
        return {
          pinoHttp: {
            level: config.get('LOG_LEVEL') ?? (env === 'test' ? 'silent' : 'info'),
            redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
            // Same id as the x-request-id header and the `requestId` of error bodies.
            genReqId: (req: IncomingMessage) => String(req.headers[REQUEST_ID_HEADER] ?? ''),
            // Path only, no headers and no query string: both may carry tokens or signatures.
            serializers: {
              req: (req: { id: unknown; method: string; url: string }) => ({
                id: req.id,
                method: req.method,
                url: req.url.split('?')[0],
              }),
              res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
            },
            // Client IP as Express resolves it (TRUST_PROXY), not the proxy's socket address.
            customProps: (req: IncomingMessage) => ({
              ip: (req as IncomingMessage & { ip?: string }).ip,
            }),
            autoLogging: {
              ignore: (req: IncomingMessage) => (req.url ?? '').startsWith('/api/v1/health'),
            },
            transport:
              env === 'development' && prettyAvailable
                ? { target: 'pino-pretty', options: { singleLine: true } }
                : undefined,
          },
        };
      },
    }),
  ],
})
export class LoggingModule {}
