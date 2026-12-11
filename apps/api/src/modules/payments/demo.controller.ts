import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { demoSimulateResponseSchema, demoSimulateSchema, Role } from '@medibook/shared';
import { type Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { DemoSimulationService } from './demo-simulation.service';

class DemoSimulateDto extends createZodDto(demoSimulateSchema) {}
class DemoSimulateEnvelopeDto extends createZodDto(
  z.object({ data: demoSimulateResponseSchema }),
) {}

/** Simulated gateway (PAYMENT_DEMO_ENABLED only; 404 otherwise). Never in production. */
@ApiTags('payments')
@Controller('payments/demo')
export class DemoController {
  constructor(private readonly demo: DemoSimulationService) {}

  /**
   * The patient's click on /demo-gateway. Authenticated owner + pay-link signature; the state
   * then changes only through the gateway's signed callback (same path as IPNs).
   */
  @Post('simulate')
  @Roles(Role.PATIENT)
  @HttpCode(200)
  @RateLimit({ name: 'demo-simulate', limit: 10, windowSeconds: 60 })
  @ApiOperation({ summary: 'Cổng DEMO: mô phỏng kết quả thanh toán (chỉ khi bật DEMO)' })
  @ApiOkResponse({ type: DemoSimulateEnvelopeDto })
  async simulate(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: DemoSimulateDto,
    @Req() req: Request,
  ): Promise<DemoSimulateEnvelopeDto> {
    return { data: await this.demo.simulate(user, body, req.ip) };
  }
}
