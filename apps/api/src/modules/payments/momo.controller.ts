import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { paymentSchema } from '@medibook/shared';
import { PaymentProvider } from '@prisma/client';
import { type Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AppException } from '../../common/exceptions/app.exception';
import { Public } from '../../common/decorators/public.decorator';
import { PaymentWebhooksService } from './payment-webhooks.service';
import { PaymentsService } from './payments.service';
import { momoIpnReply } from './providers/momo/momo-codes';
import { rawQuery } from './raw-query';
import { SkipRateLimit } from '../../common/rate-limit/rate-limit.decorator';

class PaymentEnvelopeDto extends createZodDto(z.object({ data: paymentSchema })) {}

@ApiTags('payments')
@Controller('payments/momo')
export class MomoController {
  constructor(
    private readonly webhooks: PaymentWebhooksService,
    private readonly payments: PaymentsService,
  ) {}

  /**
   * IPN (server-to-server, JSON). 204 when handled, duplicates included; 400 bad signature or
   * amount mismatch; 404 unknown order; 500 unexpected error (see momoIpnReply).
   */
  // Own limiter per (IP, provider) in PaymentWebhooksService; gateways retry in bursts.
  @SkipRateLimit()
  @Post('ipn')
  @Public()
  @HttpCode(204)
  @ApiExcludeEndpoint()
  async ipn(@Body() body: unknown, @Req() req: Request): Promise<void> {
    const ack = await this.webhooks.handleCallback(PaymentProvider.MOMO, {
      body,
      clientIp: req.ip,
    });
    const reply = momoIpnReply(ack);
    if (reply.code) throw new AppException(reply.code, reply.status, reply.code);
  }

  /** The FE return page forwards MoMo's redirect query unchanged; state comes from the DB. */
  @Get('verify-return')
  @Public()
  @ApiOperation({ summary: 'Xác minh chữ ký của redirect MoMo và trả trạng thái từ DB' })
  @ApiOkResponse({ type: PaymentEnvelopeDto })
  async verifyReturn(@Req() req: Request): Promise<PaymentEnvelopeDto> {
    return {
      data: await this.payments.verifyReturn(PaymentProvider.MOMO, { query: rawQuery(req) }),
    };
  }
}
