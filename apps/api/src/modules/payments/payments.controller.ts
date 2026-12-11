import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createPaymentResponseSchema,
  createPaymentSchema,
  paymentProvidersResponseSchema,
  paymentSchema,
  Role,
} from '@medibook/shared';
import { type Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PaymentsService } from './payments.service';

class CreatePaymentDto extends createZodDto(createPaymentSchema) {}
class CreatePaymentEnvelopeDto extends createZodDto(
  z.object({ data: createPaymentResponseSchema }),
) {}
class PaymentEnvelopeDto extends createZodDto(z.object({ data: paymentSchema })) {}
class ProvidersEnvelopeDto extends createZodDto(
  z.object({ data: paymentProvidersResponseSchema }),
) {}

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  // Declared before ':id' so "providers" is not taken for an id.
  @Get('providers')
  @Public()
  @ApiOperation({ summary: 'Các cổng thanh toán đang bật' })
  @ApiOkResponse({ type: ProvidersEnvelopeDto })
  providers(): ProvidersEnvelopeDto {
    return { data: { providers: this.payments.providers() } };
  }

  @Post()
  @Roles(Role.PATIENT)
  @HttpCode(201)
  @ApiOperation({ summary: 'Tạo giao dịch thanh toán cho lịch đang giữ chỗ' })
  @ApiCreatedResponse({ type: CreatePaymentEnvelopeDto })
  async create(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: CreatePaymentDto,
    @Req() req: Request,
  ): Promise<CreatePaymentEnvelopeDto> {
    // req.ip honours TRUST_PROXY (app.setup.ts), so X-Forwarded-For cannot be spoofed past it.
    return { data: await this.payments.create(user, body, req.ip ?? '') };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Trạng thái thanh toán (bệnh nhân của lịch hoặc admin)' })
  @ApiOkResponse({ type: PaymentEnvelopeDto })
  async get(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
  ): Promise<PaymentEnvelopeDto> {
    return { data: await this.payments.getForUser(user, id) };
  }
}
