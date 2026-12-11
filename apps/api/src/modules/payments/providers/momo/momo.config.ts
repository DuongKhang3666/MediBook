import { type Provider } from '@nestjs/common';
import { AppConfigService } from '../../../../config/app-config.service';

export const MOMO_CONFIG = Symbol('MOMO_CONFIG');

export interface MomoConfig {
  partnerCode: string;
  accessKey: string;
  secretKey: string;
  /** e.g. https://test-payment.momo.vn (paths /v2/gateway/api/* are appended). */
  endpoint: string;
  /** FE return page. */
  redirectUrl: string;
  /** Public URL of POST /api/v1/payments/momo/ipn. */
  ipnUrl: string;
}

/** `null` unless partner code, access key, secret key and the IPN URL are all set. */
export const momoConfigProvider: Provider = {
  provide: MOMO_CONFIG,
  inject: [AppConfigService],
  useFactory: (config: AppConfigService): MomoConfig | null => {
    const partnerCode = config.get('MOMO_PARTNER_CODE');
    const accessKey = config.get('MOMO_ACCESS_KEY');
    const secretKey = config.get('MOMO_SECRET_KEY');
    const ipnUrl = config.get('MOMO_IPN_URL');
    if (!partnerCode || !accessKey || !secretKey || !ipnUrl) return null;
    return {
      partnerCode,
      accessKey,
      secretKey,
      endpoint: config.get('MOMO_ENDPOINT').replace(/\/+$/, ''),
      redirectUrl: config.get('MOMO_REDIRECT_URL'),
      ipnUrl,
    };
  },
};
