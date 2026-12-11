import { type Provider } from '@nestjs/common';
import { AppConfigService } from '../../../../config/app-config.service';

export const DEMO_CONFIG = Symbol('DEMO_CONFIG');

export interface DemoConfig {
  /** HMAC-SHA256 key for pay links and callbacks (PAYMENT_DEMO_SECRET, >= 32 chars). */
  secret: string;
  /** FE origin: the simulated gateway page is `${appUrl}/demo-gateway`. */
  appUrl: string;
}

/**
 * `null` unless PAYMENT_DEMO_ENABLED=true (validateEnv then guarantees the secret and refuses the
 * flag in production): the DEMO provider is unavailable and POST /payments/demo/simulate is 404.
 */
export const demoConfigProvider: Provider = {
  provide: DEMO_CONFIG,
  inject: [AppConfigService],
  useFactory: (config: AppConfigService): DemoConfig | null => {
    const secret = config.get('PAYMENT_DEMO_SECRET');
    if (!config.get('PAYMENT_DEMO_ENABLED') || !secret) return null;
    if (config.get('NODE_ENV') === 'production') return null; // belt and braces (validateEnv)
    return { secret, appUrl: config.get('APP_URL').replace(/\/+$/, '') };
  },
};
