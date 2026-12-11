import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  appointmentDetailSchema,
  appointmentSchema,
  cancelAppointmentResponseSchema,
  cancelAppointmentSchema,
  holdRequestSchema,
  holdResponseSchema,
  myAppointmentsQuerySchema,
  Role,
} from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { HoldService } from '../booking/hold.service';
import { AppointmentCancellationService } from './appointment-cancellation.service';
import { AppointmentsService } from './appointments.service';
import { CancelActor } from './cancellation-policy';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';

const meta = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

class HoldRequestDto extends createZodDto(holdRequestSchema) {}
class HoldEnvelopeDto extends createZodDto(z.object({ data: holdResponseSchema })) {}
class MyAppointmentsQueryDto extends createZodDto(myAppointmentsQuerySchema) {}
class AppointmentListEnvelopeDto extends createZodDto(
  z.object({ data: z.array(appointmentSchema), meta }),
) {}
class AppointmentEnvelopeDto extends createZodDto(z.object({ data: appointmentDetailSchema })) {}
class CancelAppointmentDto extends createZodDto(cancelAppointmentSchema) {}
class CancelEnvelopeDto extends createZodDto(z.object({ data: cancelAppointmentResponseSchema })) {}

@ApiTags('appointments')
@Controller('appointments')
export class AppointmentsController {
  constructor(
    private readonly holds: HoldService,
    private readonly appointments: AppointmentsService,
    private readonly cancellation: AppointmentCancellationService,
  ) {}

  @RateLimit({ name: 'hold', limit: 10, windowSeconds: 60 })
  @Post('hold')
  @Roles(Role.PATIENT)
  @HttpCode(201)
  @ApiOperation({ summary: 'Giữ chỗ một khung giờ (10 phút) trước khi thanh toán' })
  @ApiCreatedResponse({ type: HoldEnvelopeDto })
  async hold(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: HoldRequestDto,
  ): Promise<HoldEnvelopeDto> {
    return { data: await this.holds.hold(user, body) };
  }

  @Delete(':id/hold')
  @Roles(Role.PATIENT)
  @HttpCode(204)
  @ApiOperation({ summary: 'Huỷ giữ chỗ' })
  @ApiNoContentResponse()
  async release(@CurrentUser() user: AuthPrincipal, @Param('id') id: string): Promise<void> {
    await this.holds.release(user, id);
  }

  // Declared before ':id' so "me" is not taken for an id.
  @Get('me')
  @Roles(Role.PATIENT)
  @ApiOperation({ summary: 'Lịch hẹn của tôi' })
  @ApiOkResponse({ type: AppointmentListEnvelopeDto })
  mine(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: MyAppointmentsQueryDto,
  ): Promise<AppointmentListEnvelopeDto> {
    return this.appointments.listMine(user, query);
  }

  @RateLimit({ name: 'cancel', limit: 10, windowSeconds: 60 })
  @Post(':id/cancel')
  @Roles(Role.PATIENT)
  @HttpCode(200)
  @ApiOperation({
    summary: 'Huỷ lịch đã xác nhận (hoàn 100% nếu còn từ 24 giờ trở lên trước giờ khám)',
  })
  @ApiOkResponse({ type: CancelEnvelopeDto })
  async cancel(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: CancelAppointmentDto,
  ): Promise<CancelEnvelopeDto> {
    const { refundAmount } = await this.cancellation.cancel({
      appointmentId: id,
      actor: CancelActor.PATIENT,
      actorUserId: user.id,
      reason: body.reason,
      expectedRefundAmount: body.expectedRefundAmount,
    });
    return { data: { appointment: await this.appointments.getForUser(user, id), refundAmount } };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết lịch hẹn (bệnh nhân, bác sĩ của lịch, hoặc admin)' })
  @ApiOkResponse({ type: AppointmentEnvelopeDto })
  async get(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
  ): Promise<AppointmentEnvelopeDto> {
    return { data: await this.appointments.getForUser(user, id) };
  }
}
