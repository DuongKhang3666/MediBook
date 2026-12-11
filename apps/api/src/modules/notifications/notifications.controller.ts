import { Controller, Get, HttpCode, Param, Patch, Query } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  notificationListQuerySchema,
  notificationSchema,
  unreadCountSchema,
} from '@medibook/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { type AuthPrincipal } from '../../common/auth/auth-principal';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { NotificationsService } from './notifications.service';

const meta = z.object({ page: z.number(), pageSize: z.number(), total: z.number() });

class NotificationListQueryDto extends createZodDto(notificationListQuerySchema) {}
class NotificationListEnvelopeDto extends createZodDto(
  z.object({ data: z.array(notificationSchema), meta }),
) {}
class NotificationEnvelopeDto extends createZodDto(z.object({ data: notificationSchema })) {}
class UnreadCountEnvelopeDto extends createZodDto(z.object({ data: unreadCountSchema })) {}

/** Any signed-in role (global JwtAuthGuard). */
@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'Danh sách thông báo của tôi' })
  @ApiOkResponse({ type: NotificationListEnvelopeDto })
  list(
    @CurrentUser() user: AuthPrincipal,
    @Query() query: NotificationListQueryDto,
  ): Promise<NotificationListEnvelopeDto> {
    return this.notifications.list(user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Số thông báo chưa đọc' })
  @ApiOkResponse({ type: UnreadCountEnvelopeDto })
  async unreadCount(@CurrentUser() user: AuthPrincipal): Promise<UnreadCountEnvelopeDto> {
    return { data: { count: await this.notifications.unreadCount(user.id) } };
  }

  @Patch('read-all')
  @HttpCode(204)
  @ApiOperation({ summary: 'Đánh dấu tất cả đã đọc' })
  @ApiNoContentResponse()
  async readAll(@CurrentUser() user: AuthPrincipal): Promise<void> {
    await this.notifications.markAllRead(user.id);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Đánh dấu một thông báo đã đọc' })
  @ApiOkResponse({ type: NotificationEnvelopeDto })
  async read(
    @CurrentUser() user: AuthPrincipal,
    @Param('id') id: string,
  ): Promise<NotificationEnvelopeDto> {
    return { data: await this.notifications.markRead(user.id, id) };
  }
}
