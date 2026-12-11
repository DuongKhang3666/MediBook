import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type Notification,
  type NotificationListQuery,
  type NotificationType,
  type PaginationMeta,
} from '@medibook/shared';
import { type Notification as NotificationRow, Prisma } from '@prisma/client';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RealtimeEmitter } from '../realtime/realtime-emitter';

export interface NewNotification {
  type: NotificationType;
  title: string;
  body: string;
  data?: { appointmentId?: string; paymentId?: string };
}

export function toNotificationDto(n: NotificationRow): Notification {
  const data = (n.data ?? null) as Notification['data'];
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    data,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}

/** In-app notifications (SYSTEM_DESIGN 7, 12.2): persisted first, then pushed over /notifications. */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeEmitter,
  ) {}

  /** Stores the notification and emits `notification:new` (best effort) to the user's room. */
  async create(userId: string, input: NewNotification): Promise<Notification> {
    const row = await this.prisma.notification.create({
      data: {
        userId,
        type: input.type,
        title: input.title,
        body: input.body,
        data: input.data ?? Prisma.JsonNull,
      },
    });
    const dto = toNotificationDto(row);
    this.realtime.notificationNew(userId, dto);
    return dto;
  }

  async list(
    userId: string,
    query: NotificationListQuery,
  ): Promise<{ data: Notification[]; meta: PaginationMeta }> {
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(query.unread ? { readAt: null } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return {
      data: rows.map(toNotificationDto),
      meta: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  /** Idempotent; another user's id is a 404 (no existence leak). */
  async markRead(userId: string, id: string): Promise<Notification> {
    const row = await this.prisma.notification.findFirst({ where: { id, userId } });
    if (!row) throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    if (row.readAt) return toNotificationDto(row);
    const updated = await this.prisma.notification.update({
      where: { id },
      data: { readAt: new Date() },
    });
    return toNotificationDto(updated);
  }

  async markAllRead(userId: string): Promise<number> {
    const res = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return res.count;
  }
}
