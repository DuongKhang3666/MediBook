import { Controller, Headers, HttpCode, Post, type RawBodyRequest, Req } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { PaymentProvider } from '@prisma/client';
import { type Request } from 'express';
import { AppException } from '../../common/exceptions/app.exception';
import { Public } from '../../common/decorators/public.decorator';
import { PaymentWebhooksService } from './payment-webhooks.service';
import { stripeWebhookReply } from './providers/stripe/stripe-mapping';
import { SkipRateLimit } from '../../common/rate-limit/rate-limit.decorator';

@ApiTags('payments')
@Controller('payments/stripe')
export class StripeController {
  constructor(private readonly webhooks: PaymentWebhooksService) {}

  /**
   * Webhook (`payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`).
   * Verified on the raw request bytes (`NestFactory.create(..., { rawBody: true })`).
   * 200 handled/duplicate/ignored · 400 bad signature or amount mismatch · 500 retry.
   */
  // Own limiter per (IP, provider) in PaymentWebhooksService; gateways retry in bursts.
  @SkipRateLimit()
  @Post('webhook')
  @Public()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ): Promise<{ received: true }> {
    const ack = await this.webhooks.handleCallback(PaymentProvider.STRIPE, {
      body: req.rawBody,
      headers: { 'stripe-signature': signature },
      clientIp: req.ip,
    });
    const reply = stripeWebhookReply(ack);
    if (reply.code) throw new AppException(reply.code, reply.status, reply.code);
    return { received: true };
  }
}
