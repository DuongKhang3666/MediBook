import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@medibook/shared';
import { type Request } from 'express';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { AvatarService } from './avatar.service';
import { PatientProfileService } from './patient-profile.service';
import {
  AuthUserEnvelopeDto,
  AvatarUploadUrlEnvelopeDto,
  AvatarUploadUrlRequestDto,
  ChangePasswordDto,
  PatientProfileEnvelopeDto,
  SetAvatarDto,
  UpdateMeDto,
  UpdatePatientProfileDto,
} from './users.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly patientProfiles: PatientProfileService,
    private readonly avatars: AvatarService,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'Thông tin tài khoản đang đăng nhập' })
  @ApiOkResponse({ type: AuthUserEnvelopeDto })
  async me(@CurrentUser() user: AuthPrincipal): Promise<AuthUserEnvelopeDto> {
    return { data: await this.users.getMe(user.id) };
  }

  @Patch('me')
  @ApiOperation({ summary: 'Cập nhật họ tên, số điện thoại' })
  @ApiOkResponse({ type: AuthUserEnvelopeDto })
  async updateMe(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: UpdateMeDto,
  ): Promise<AuthUserEnvelopeDto> {
    return { data: await this.users.updateMe(user.id, body) };
  }

  @Patch('me/password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Đổi mật khẩu; đăng xuất mọi phiên' })
  @ApiNoContentResponse()
  async changePassword(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: ChangePasswordDto,
  ): Promise<void> {
    await this.users.changePassword(user.id, body);
  }

  @Get('me/patient-profile')
  @Roles(Role.PATIENT)
  @ApiOperation({ summary: 'Thông tin sức khoẻ của bệnh nhân' })
  @ApiOkResponse({ type: PatientProfileEnvelopeDto })
  async patientProfile(@CurrentUser() user: AuthPrincipal): Promise<PatientProfileEnvelopeDto> {
    return { data: await this.patientProfiles.get(user.id) };
  }

  @Put('me/patient-profile')
  @Roles(Role.PATIENT)
  @RateLimit({ name: 'patient-profile', limit: 20, windowSeconds: 60 })
  @ApiOperation({ summary: 'Cập nhật toàn bộ thông tin sức khoẻ (ghi audit log)' })
  @ApiOkResponse({ type: PatientProfileEnvelopeDto })
  async updatePatientProfile(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: UpdatePatientProfileDto,
    @Req() req: Request,
  ): Promise<PatientProfileEnvelopeDto> {
    return { data: await this.patientProfiles.update(user.id, body, { ip: req.ip }) };
  }

  @Post('me/avatar/upload-url')
  @RateLimit({ name: 'avatar', limit: 10, windowSeconds: 60 })
  @ApiOperation({ summary: 'Presigned PUT để tải ảnh đại diện (JPG/PNG/WebP, tối đa 2MB)' })
  @ApiCreatedResponse({ type: AvatarUploadUrlEnvelopeDto })
  async avatarUploadUrl(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: AvatarUploadUrlRequestDto,
  ): Promise<AvatarUploadUrlEnvelopeDto> {
    return { data: await this.avatars.uploadUrl(user.id, body) };
  }

  @Patch('me/avatar')
  @ApiOperation({ summary: 'Dùng ảnh vừa tải lên làm ảnh đại diện' })
  @ApiOkResponse({ type: AuthUserEnvelopeDto })
  async setAvatar(
    @CurrentUser() user: AuthPrincipal,
    @Body() body: SetAvatarDto,
  ): Promise<AuthUserEnvelopeDto> {
    return { data: await this.avatars.set(user.id, body.fileKey) };
  }

  @Delete('me/avatar')
  @ApiOperation({ summary: 'Xoá ảnh đại diện' })
  @ApiOkResponse({ type: AuthUserEnvelopeDto })
  async removeAvatar(@CurrentUser() user: AuthPrincipal): Promise<AuthUserEnvelopeDto> {
    return { data: await this.avatars.remove(user.id) };
  }
}
