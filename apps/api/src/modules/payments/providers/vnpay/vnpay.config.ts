import { type Provider } from '@nestjs/common';
import { AppConfigService } from '../../../../config/app-config.service';

export const VNPAY_CONFIG = Symbol('VNPAY_CONFIG');

export interface VnpayConfig {
  tmnCode: string;
  hashSecret: string;
  paymentUrl: string;
  apiUrl: string;
  returnUrl: string;
}

/** `null` when VNPAY_TMN_CODE / VNPAY_HASH_SECRET are unset: the provider is unavailable. */
export const vnpayConfigProvider: Provider = {
  provide: VNPAY_CONFIG,
  inject: [AppConfigService],
  useFactory: (config: AppConfigService): VnpayConfig | null => {
    const tmnCode = config.get('VNPAY_TMN_CODE');
    const hashSecret = config.get('VNPAY_HASH_SECRET');
    if (!tmnCode || !hashSecret) return null;
    return {
      tmnCode,
      hashSecret,
      paymentUrl: config.get('VNPAY_PAYMENT_URL'),
      apiUrl: config.get('VNPAY_API_URL'),
      returnUrl: config.get('VNPAY_RETURN_URL'),
    };
  },
};
