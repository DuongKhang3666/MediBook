import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  doctorDetailSchema,
  doctorProfileUpdateSchema,
  Role,
  scheduleExceptionCreateSchema,
  scheduleExceptionSchema,
  weeklyScheduleSchema,
  weeklyShiftSchema,
} from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { SchedulesService } from './schedules.service';

class WeeklyScheduleDto extends createZodDto(weeklyScheduleSchema) {}
class ExceptionCreateDto extends createZodDto(scheduleExceptionCreateSchema) {}
class ProfileUpdateDto extends createZodDto(doctorProfileUpdateSchema) {}
class WeeklyEnvelopeDto extends createZodDto(
  z.object({ data: z.object({ shifts: z.array(weeklyShiftSchema) }) }),
) {}
class ExceptionEnvelopeDto extends createZodDto(z.object({ data: scheduleExceptionSchema })) {}
class ExceptionListEnvelopeDto extends createZodDto(
  z.object({ data: z.array(scheduleExceptionSchema) }),
) {}
class ProfileEnvelopeDto extends createZodDto(z.object({ data: doctorDetailSchema })) {}

@ApiTags('doctor')
@ApiBearerAuth()
@Roles(Role.DOCTOR)
@Controller('doctor')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get('schedule/weekly')
  @ApiOperation({ summary: 'Lịch mẫu theo tuần của tôi' })
  @ApiOkResponse({ type: WeeklyEnvelopeDto })
  async getWeekly(@CurrentUser() user: AuthPrincipal): Promise<WeeklyEnvelopeDto> {
    return { data: { shifts: await this.schedules.getWeekly(user.id) } };
  }

  @Put('schedule/weekly')
  @ApiOperation({ summary: 'Thay toàn bộ lịch mẫu theo tuần; slot tương lai được sinh lại' })
  @ApiOkResponse({ type: WeeklyEnvelopeDto })
  async putWeekly(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: WeeklyScheduleDto,
  ): Promise<WeeklyEnvelopeDto> {
    return { data: { shifts: await this.schedules.replaceWeekly(user.id, body) } };
  }

  @Get('schedule/exceptions')
  @ApiOperation({ summary: 'Ngày nghỉ sắp tới' })
  @ApiOkResponse({ type: ExceptionListEnvelopeDto })
  async listExceptions(@CurrentUser() user: AuthPrincipal): Promise<ExceptionListEnvelopeDto> {
    return { data: await this.schedules.listExceptions(user.id) };
  }

  @Post('schedule/exceptions')
  @ApiOperation({ summary: 'Thêm ngày nghỉ (cả ngày hoặc theo giờ)' })
  @ApiCreatedResponse({ type: ExceptionEnvelopeDto })
  async addException(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: ExceptionCreateDto,
  ): Promise<ExceptionEnvelopeDto> {
    return { data: await this.schedules.addException(user.id, body) };
  }

  @Delete('schedule/exceptions/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Xoá ngày nghỉ' })
  @ApiNoContentResponse()
  async removeException(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
  ): Promise<void> {
    await this.schedules.removeException(user.id, id);
  }

  @Get('profile')
  @ApiOperation({ summary: 'Hồ sơ bác sĩ của tôi' })
  @ApiOkResponse({ type: ProfileEnvelopeDto })
  async getProfile(@CurrentUser() user: AuthPrincipal): Promise<ProfileEnvelopeDto> {
    return { data: await this.schedules.getProfile(user.id) };
  }

  @Patch('profile')
  @ApiOperation({ summary: 'Sửa bio, phí khám, thời lượng slot, nhận/ngừng nhận lịch' })
  @ApiOkResponse({ type: ProfileEnvelopeDto })
  async updateProfile(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: ProfileUpdateDto,
  ): Promise<ProfileEnvelopeDto> {
    return { data: await this.schedules.updateProfile(user.id, body) };
  }
}
