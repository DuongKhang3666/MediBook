import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  createRecordSchema,
  downloadUrlResponseSchema,
  medicalRecordSchema,
  recordUploadUrlRequestSchema,
  recordUploadUrlResponseSchema,
  Role,
} from '@medibook/shared';
import { type Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RecordsService } from './records.service';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';

class UploadUrlRequestDto extends createZodDto(recordUploadUrlRequestSchema) {}
class UploadUrlEnvelopeDto extends createZodDto(
  z.object({ data: recordUploadUrlResponseSchema }),
) {}
class CreateRecordDto extends createZodDto(createRecordSchema) {}
class RecordEnvelopeDto extends createZodDto(z.object({ data: medicalRecordSchema })) {}
class RecordListEnvelopeDto extends createZodDto(
  z.object({ data: z.array(medicalRecordSchema) }),
) {}
class DownloadEnvelopeDto extends createZodDto(z.object({ data: downloadUrlResponseSchema })) {}

@ApiTags('records')
@Controller('records')
@Roles(Role.PATIENT)
export class PatientRecordsController {
  constructor(private readonly records: RecordsService) {}

  @RateLimit({ name: 'record-upload', limit: 20, windowSeconds: 60 })
  @Post('upload-url')
  @ApiOperation({ summary: 'Xin URL tải hồ sơ y tế lên (PDF/JPG/PNG, tối đa 10MB)' })
  @ApiCreatedResponse({ type: UploadUrlEnvelopeDto })
  async uploadUrl(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: UploadUrlRequestDto,
  ): Promise<UploadUrlEnvelopeDto> {
    return { data: await this.records.patientUploadUrl(user.id, body) };
  }

  @Post()
  @ApiOperation({ summary: 'Lưu hồ sơ sau khi tải tệp lên' })
  @ApiCreatedResponse({ type: RecordEnvelopeDto })
  async create(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: CreateRecordDto,
  ): Promise<RecordEnvelopeDto> {
    return { data: await this.records.patientCreate(user.id, body) };
  }

  @Get()
  @ApiOperation({ summary: 'Hồ sơ y tế của tôi' })
  @ApiOkResponse({ type: RecordListEnvelopeDto })
  async list(@CurrentUser() user: AuthPrincipal): Promise<RecordListEnvelopeDto> {
    return { data: await this.records.patientList(user.id) };
  }

  @Get(':id/download-url')
  @ApiOperation({ summary: 'URL xem hồ sơ (5 phút, có ghi audit log)' })
  @ApiOkResponse({ type: DownloadEnvelopeDto })
  async downloadUrl(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<DownloadEnvelopeDto> {
    return { data: await this.records.patientDownloadUrl(user.id, id, { ip: req.ip }) };
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Xoá hồ sơ do chính tôi tải lên' })
  @ApiNoContentResponse()
  async remove(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.records.patientDelete(user.id, id, { ip: req.ip });
  }
}

@ApiTags('records')
@Controller('doctor')
@Roles(Role.DOCTOR)
export class DoctorRecordsController {
  constructor(private readonly records: RecordsService) {}

  @Get('patients/:patientId/records')
  @ApiOperation({ summary: 'Hồ sơ của bệnh nhân có lịch với tôi (có ghi audit log)' })
  @ApiOkResponse({ type: RecordListEnvelopeDto })
  async list(
    @CurrentUser() user: AuthPrincipal,
    @Param('patientId') patientId: string,
    @Req() req: Request,
  ): Promise<RecordListEnvelopeDto> {
    return { data: await this.records.doctorListForPatient(user.id, patientId, { ip: req.ip }) };
  }

  @Get('records/:id/download-url')
  @ApiOperation({ summary: 'URL xem hồ sơ của bệnh nhân (có ghi audit log)' })
  @ApiOkResponse({ type: DownloadEnvelopeDto })
  async downloadUrl(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<DownloadEnvelopeDto> {
    return { data: await this.records.doctorDownloadUrl(user.id, id, { ip: req.ip }) };
  }

  @RateLimit({ name: 'record-upload', limit: 20, windowSeconds: 60 })
  @Post('appointments/:id/records/upload-url')
  @ApiOperation({ summary: 'Xin URL đính kèm tệp vào lịch khám' })
  @ApiCreatedResponse({ type: UploadUrlEnvelopeDto })
  async uploadUrl(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: UploadUrlRequestDto,
  ): Promise<UploadUrlEnvelopeDto> {
    return { data: await this.records.doctorUploadUrl(user.id, id, body) };
  }

  @Post('appointments/:id/records')
  @ApiOperation({ summary: 'Lưu tệp đính kèm của lịch khám' })
  @ApiCreatedResponse({ type: RecordEnvelopeDto })
  async create(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
    @Body() body: CreateRecordDto,
  ): Promise<RecordEnvelopeDto> {
    return { data: await this.records.doctorCreate(user.id, id, body) };
  }
}
