import { Body, Controller, Get, HttpCode, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  completeAppointmentSchema,
  doctorAppointmentsQuerySchema,
  Role,
  staffAppointmentSchema,
} from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { StaffAppointmentsService } from './staff-appointments.service';

const meta = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

class DoctorAppointmentsQueryDto extends createZodDto(doctorAppointmentsQuerySchema) {}
class CompleteAppointmentDto extends createZodDto(completeAppointmentSchema) {}
class StaffAppointmentListEnvelopeDto extends createZodDto(
  z.object({ data: z.array(staffAppointmentSchema), meta }),
) {}
class StaffAppointmentEnvelopeDto extends createZodDto(
  z.object({ data: staffAppointmentSchema }),
) {}

/** The signed-in doctor's visits (SYSTEM_DESIGN 12.2 "Bác sĩ"). Another doctor's id is a 404. */
@ApiTags('doctor')
@ApiBearerAuth()
@Roles(Role.DOCTOR)
@Controller('doctor/appointments')
export class DoctorAppointmentsController {
  constructor(private readonly staff: StaffAppointmentsService) {}

  @Get()
  @ApiOperation({ summary: 'Lịch khám của tôi trong một ngày (mặc định hôm nay)' })
  @ApiOkResponse({ type: StaffAppointmentListEnvelopeDto })
  list(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: DoctorAppointmentsQueryDto,
  ): Promise<StaffAppointmentListEnvelopeDto> {
    return this.staff.listForDoctor(user.id, query);
  }

  @Patch(':id/check-in')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Bệnh nhân đã đến (từ 60 phút trước giờ khám đến 30 phút sau giờ kết thúc)',
  })
  @ApiOkResponse({ type: StaffAppointmentEnvelopeDto })
  async checkIn(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
  ): Promise<StaffAppointmentEnvelopeDto> {
    return { data: await this.staff.checkIn(user.id, id) };
  }

  @Patch(':id/complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Kết thúc khám, kèm ghi chú của bác sĩ' })
  @ApiOkResponse({ type: StaffAppointmentEnvelopeDto })
  async complete(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: CompleteAppointmentDto,
  ): Promise<StaffAppointmentEnvelopeDto> {
    return { data: await this.staff.complete(user.id, id, body.notes) };
  }

  @Patch(':id/no-show')
  @HttpCode(200)
  @ApiOperation({ summary: 'Bệnh nhân không đến (sau giờ bắt đầu khám)' })
  @ApiOkResponse({ type: StaffAppointmentEnvelopeDto })
  async noShow(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
  ): Promise<StaffAppointmentEnvelopeDto> {
    return { data: await this.staff.noShow(user.id, id) };
  }
}
