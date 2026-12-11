import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  adminAppointmentsQuerySchema,
  cancelAppointmentResponseSchema,
  cancelAppointmentSchema,
  Role,
  staffAppointmentSchema,
} from '@medibook/shared';
import { type Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AppointmentCancellationService } from './appointment-cancellation.service';
import { AppointmentsService } from './appointments.service';
import { CancelActor } from './cancellation-policy';
import { StaffAppointmentsService } from './staff-appointments.service';

const meta = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

class AdminAppointmentsQueryDto extends createZodDto(adminAppointmentsQuerySchema) {}
class CancelAppointmentDto extends createZodDto(cancelAppointmentSchema) {}
class StaffAppointmentListEnvelopeDto extends createZodDto(
  z.object({ data: z.array(staffAppointmentSchema), meta }),
) {}
class CancelEnvelopeDto extends createZodDto(z.object({ data: cancelAppointmentResponseSchema })) {}

/** Admin appointments (SYSTEM_DESIGN 12.2 "Admin"). Lives with the booking engine it drives. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('admin/appointments')
export class AdminAppointmentsController {
  constructor(
    private readonly staff: StaffAppointmentsService,
    private readonly appointments: AppointmentsService,
    private readonly cancellation: AppointmentCancellationService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách lịch hẹn (lọc theo trạng thái, bác sĩ, mã/bệnh nhân, ngày)' })
  @ApiOkResponse({ type: StaffAppointmentListEnvelopeDto })
  list(@Query() query: AdminAppointmentsQueryDto): Promise<StaffAppointmentListEnvelopeDto> {
    return this.staff.listForAdmin(query);
  }

  /**
   * CONFIRMED only (also after its start, e.g. the clinic could not see the patient), always a
   * 100% refund, audit-logged. CHECKED_IN or later is a visit that happened: not cancellable.
   */
  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Huỷ lịch đã xác nhận, hoàn 100% và ghi nhật ký' })
  @ApiOkResponse({ type: CancelEnvelopeDto })
  async cancel(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: CancelAppointmentDto,
    @Req() req: Request,
  ): Promise<CancelEnvelopeDto> {
    const { refundAmount } = await this.cancellation.cancel({
      appointmentId: id,
      actor: CancelActor.ADMIN,
      actorUserId: user.id,
      reason: body.reason,
      ip: req.ip ?? null,
    });
    return { data: { appointment: await this.appointments.getForUser(user, id), refundAmount } };
  }
}
