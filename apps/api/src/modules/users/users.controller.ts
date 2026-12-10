import { Body, Controller, Get, HttpCode, HttpStatus, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUserEnvelopeDto, ChangePasswordDto, UpdateMeDto } from './users.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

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
}
