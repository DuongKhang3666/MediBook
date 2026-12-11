import { z } from 'zod';
import { NotificationType } from '../enums';
import { paginationQuerySchema } from './common';

export const notificationTypeSchema = z.enum(NotificationType);

/** In-app notification (SYSTEM_DESIGN 7, 12.2). `data` carries ids for deep links only. */
export const notificationSchema = z.object({
  id: z.string(),
  type: notificationTypeSchema,
  title: z.string(),
  body: z.string(),
  data: z
    .object({ appointmentId: z.string().optional(), paymentId: z.string().optional() })
    .nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Notification = z.infer<typeof notificationSchema>;

/** GET /notifications?unread=&page=&limit= */
export const notificationListQuerySchema = paginationQuerySchema.extend({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

/** GET /notifications/unread-count */
export const unreadCountSchema = z.object({ count: z.number().int().nonnegative() });
export type UnreadCount = z.infer<typeof unreadCountSchema>;
