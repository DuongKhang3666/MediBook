import { Controller, Get, HttpCode, Req } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { paymentSchema } from '@medibook/shared';
import { PaymentProvider } from '@prisma/client';
import { type Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { Public } from '../../common/decorators/public.decorator';
import { PaymentWebhooksService } from './payment-webhooks.service';
import { PaymentsService } from './payments.service';
import { type VnpayIpnReply, vnpayIpnReply } from './providers/vnpay/vnpay-codes';
import { rawQuery } from './raw-query';
import { SkipRateLimit } from '../../common/rate-limit/rate-limit.decorator';

class PaymentEnvelopeDto extends createZodDto(z.object({ data: paymentSchema })) {}

@ApiTags('payments')
@Controller('payments/vnpay')
export class VnpayController {
  constructor(
    private readonly webhooks: PaymentWebhooksService,
    private readonly payments: PaymentsService,
  ) {}

  /**
   * IPN (server-to-server). Always HTTP 200 with `{ RspCode, Message }`:
   * 00 ok · 01 order not found · 02 already confirmed · 04 invalid amount · 97 bad signature ·
   * 99 other error (VNPay retries 01/04/97/99).
   */
  // Own limiter per (IP, provider) in PaymentWebhooksService; gateways retry in bursts.
  @SkipRateLimit()
  @Get('ipn')
  @Public()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async ipn(@Req() req: Request): Promise<VnpayIpnReply> {
    const ack = await this.webhooks.handleCallback(PaymentProvider.VNPAY, {
      query: rawQuery(req),
      clientIp: req.ip,
    });
    return vnpayIpnReply(ack);
  }

  /** The FE return page forwards VNPay's query string unchanged; state comes from the DB. */
  @Get('verify-return')
  @Public()
  @ApiOperation({ summary: 'Xác minh chữ ký của return URL VNPay và trả trạng thái từ DB' })
  @ApiOkResponse({ type: PaymentEnvelopeDto })
  async verifyReturn(@Req() req: Request): Promise<PaymentEnvelopeDto> {
    return {
      data: await this.payments.verifyReturn(PaymentProvider.VNPAY, { query: rawQuery(req) }),
    };
  }
}
