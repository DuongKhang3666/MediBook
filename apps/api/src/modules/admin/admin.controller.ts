import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  adminDoctorCreateSchema,
  adminDoctorListQuerySchema,
  adminDoctorSchema,
  adminDoctorUpdateSchema,
  adminPaymentSchema,
  adminPaymentsQuerySchema,
  adminRefundSchema,
  adminSpecialtySchema,
  adminUserListQuerySchema,
  adminUserSchema,
  adminUserUpdateSchema,
  auditLogQuerySchema,
  auditLogSchema,
  downloadUrlResponseSchema,
  revenuePointSchema,
  revenueQuerySchema,
  Role,
  specialtyInputSchema,
  specialtyUpdateSchema,
  statsOverviewSchema,
  statsRangeQuerySchema,
} from '@medibook/shared';
import { type Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RecordsService } from '../records/records.service';
import { AdminAuditService } from './admin-audit.service';
import { type Actor, AdminCatalogService } from './admin-catalog.service';
import { AdminPaymentsService } from './admin-payments.service';
import { AdminStatsService } from './admin-stats.service';
import { AdminUsersService } from './admin-users.service';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';

const meta = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });
const envelope = <T extends z.ZodType>(schema: T) => z.object({ data: schema });
const page = <T extends z.ZodType>(schema: T) => z.object({ data: z.array(schema), meta });

class SpecialtyInputDto extends createZodDto(specialtyInputSchema) {}
class SpecialtyUpdateDto extends createZodDto(specialtyUpdateSchema) {}
class SpecialtyEnvelopeDto extends createZodDto(envelope(adminSpecialtySchema)) {}
class SpecialtyListEnvelopeDto extends createZodDto(envelope(z.array(adminSpecialtySchema))) {}
class DoctorCreateDto extends createZodDto(adminDoctorCreateSchema) {}
class DoctorUpdateDto extends createZodDto(adminDoctorUpdateSchema) {}
class DoctorListQueryDto extends createZodDto(adminDoctorListQuerySchema) {}
class DoctorEnvelopeDto extends createZodDto(envelope(adminDoctorSchema)) {}
class DoctorPageDto extends createZodDto(page(adminDoctorSchema)) {}
class UserListQueryDto extends createZodDto(adminUserListQuerySchema) {}
class UserUpdateDto extends createZodDto(adminUserUpdateSchema) {}
class UserEnvelopeDto extends createZodDto(envelope(adminUserSchema)) {}
class UserPageDto extends createZodDto(page(adminUserSchema)) {}
class PaymentsQueryDto extends createZodDto(adminPaymentsQuerySchema) {}
class PaymentEnvelopeDto extends createZodDto(envelope(adminPaymentSchema)) {}
class PaymentPageDto extends createZodDto(page(adminPaymentSchema)) {}
class RefundDto extends createZodDto(adminRefundSchema) {}
class StatsRangeQueryDto extends createZodDto(statsRangeQuerySchema) {}
class RevenueQueryDto extends createZodDto(revenueQuerySchema) {}
class StatsOverviewEnvelopeDto extends createZodDto(envelope(statsOverviewSchema)) {}
class RevenueEnvelopeDto extends createZodDto(envelope(z.array(revenuePointSchema))) {}
class AuditQueryDto extends createZodDto(auditLogQuerySchema) {}
class AuditPageDto extends createZodDto(page(auditLogSchema)) {}
class DownloadEnvelopeDto extends createZodDto(envelope(downloadUrlResponseSchema)) {}

const actorOf = (user: AuthPrincipal, req: Request): Actor => ({ id: user.id, ip: req.ip });

@ApiTags('admin')
@Controller('admin')
@Roles(Role.ADMIN)
export class AdminController {
  constructor(
    private readonly catalog: AdminCatalogService,
    private readonly users: AdminUsersService,
    private readonly payments: AdminPaymentsService,
    private readonly stats: AdminStatsService,
    private readonly auditLogs: AdminAuditService,
    private readonly records: RecordsService,
  ) {}

  // ---- specialties ----
  @Get('specialties')
  @ApiOperation({ summary: 'Tất cả chuyên khoa (kể cả đang ẩn)' })
  @ApiOkResponse({ type: SpecialtyListEnvelopeDto })
  async listSpecialties(): Promise<SpecialtyListEnvelopeDto> {
    return { data: await this.catalog.listSpecialties() };
  }

  @Post('specialties')
  @ApiCreatedResponse({ type: SpecialtyEnvelopeDto })
  async createSpecialty(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Body() body: SpecialtyInputDto,
  ): Promise<SpecialtyEnvelopeDto> {
    return { data: await this.catalog.createSpecialty(actorOf(user, req), body) };
  }

  @Patch('specialties/:id')
  @ApiOkResponse({ type: SpecialtyEnvelopeDto })
  async updateSpecialty(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: SpecialtyUpdateDto,
  ): Promise<SpecialtyEnvelopeDto> {
    return { data: await this.catalog.updateSpecialty(actorOf(user, req), id, body) };
  }

  @Delete('specialties/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Xoá chuyên khoa chưa có bác sĩ' })
  @ApiNoContentResponse()
  async deleteSpecialty(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<void> {
    await this.catalog.deleteSpecialty(actorOf(user, req), id);
  }

  // ---- doctors ----
  @Get('doctors')
  @ApiOkResponse({ type: DoctorPageDto })
  listDoctors(@Query() query: DoctorListQueryDto): Promise<DoctorPageDto> {
    return this.catalog.listDoctors(query);
  }

  @Get('doctors/:id')
  @ApiOkResponse({ type: DoctorEnvelopeDto })
  async getDoctor(@Param('id') id: string): Promise<DoctorEnvelopeDto> {
    return { data: await this.catalog.getDoctor(id) };
  }

  @Post('doctors')
  @ApiOperation({ summary: 'Tạo bác sĩ và gửi email mời đặt mật khẩu' })
  @ApiCreatedResponse({ type: DoctorEnvelopeDto })
  async createDoctor(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Body() body: DoctorCreateDto,
  ): Promise<DoctorEnvelopeDto> {
    return { data: await this.catalog.createDoctor(actorOf(user, req), body) };
  }

  @Post('doctors/:id/invite')
  @HttpCode(204)
  @ApiOperation({ summary: 'Gửi lại email mời (bác sĩ chưa đặt mật khẩu)' })
  @ApiNoContentResponse()
  async resendInvite(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<void> {
    await this.catalog.resendInvite(actorOf(user, req), id);
  }

  @Patch('doctors/:id')
  @ApiOkResponse({ type: DoctorEnvelopeDto })
  async updateDoctor(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: DoctorUpdateDto,
  ): Promise<DoctorEnvelopeDto> {
    return { data: await this.catalog.updateDoctor(actorOf(user, req), id, body) };
  }

  @Delete('doctors/:id')
  @ApiOperation({ summary: 'Khoá bác sĩ (xoá mềm: giữ lịch sử khám và thanh toán)' })
  @ApiOkResponse({ type: DoctorEnvelopeDto })
  async deactivateDoctor(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<DoctorEnvelopeDto> {
    return { data: await this.catalog.deactivateDoctor(actorOf(user, req), id) };
  }

  // ---- users ----
  @Get('users')
  @ApiOkResponse({ type: UserPageDto })
  listUsers(@Query() query: UserListQueryDto): Promise<UserPageDto> {
    return this.users.list(query);
  }

  @Patch('users/:id')
  @ApiOperation({ summary: 'Khoá hoặc mở tài khoản' })
  @ApiOkResponse({ type: UserEnvelopeDto })
  async updateUser(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: UserUpdateDto,
  ): Promise<UserEnvelopeDto> {
    return { data: await this.users.setActive(actorOf(user, req), id, body.isActive) };
  }

  // ---- payments ----
  @Get('payments')
  @ApiOkResponse({ type: PaymentPageDto })
  listPayments(@Query() query: PaymentsQueryDto): Promise<PaymentPageDto> {
    return this.payments.list(query);
  }

  @RateLimit({ name: 'admin-refund', limit: 10, windowSeconds: 60 })
  @Post('payments/:id/refund')
  @ApiOperation({ summary: 'Hoàn tiền thủ công' })
  @ApiCreatedResponse({ type: PaymentEnvelopeDto })
  async refund(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: RefundDto,
  ): Promise<PaymentEnvelopeDto> {
    return { data: await this.payments.refund(actorOf(user, req), id, body) };
  }

  // ---- stats ----
  @Get('stats/overview')
  @ApiOkResponse({ type: StatsOverviewEnvelopeDto })
  async overview(@Query() query: StatsRangeQueryDto): Promise<StatsOverviewEnvelopeDto> {
    return { data: await this.stats.overview(query) };
  }

  @Get('stats/revenue')
  @ApiOkResponse({ type: RevenueEnvelopeDto })
  async revenue(@Query() query: RevenueQueryDto): Promise<RevenueEnvelopeDto> {
    return { data: await this.stats.revenue(query) };
  }

  // ---- audit & records ----
  @Get('audit-logs')
  @ApiOkResponse({ type: AuditPageDto })
  auditLogsList(@Query() query: AuditQueryDto): Promise<AuditPageDto> {
    return this.auditLogs.list(query);
  }

  @Get('records/:id/download-url')
  @ApiOperation({ summary: 'Xem hồ sơ y tế (có ghi audit log)' })
  @ApiOkResponse({ type: DownloadEnvelopeDto })
  async recordDownload(
    @CurrentUser() user: AuthPrincipal,
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<DownloadEnvelopeDto> {
    return { data: await this.records.adminDownloadUrl(user.id, id, { ip: req.ip }) };
  }
}
