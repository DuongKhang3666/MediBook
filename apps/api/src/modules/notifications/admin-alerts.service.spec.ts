import { type PrismaService } from '../../infra/prisma/prisma.service';
import {
  AdminAlertKind,
  AdminAlertsService,
  paymentIdFromAlertKey,
} from './admin-alerts.service';
import { type NotificationsService } from './notifications.service';

function setup(admins: { id: string }[]) {
  const prisma = {
    user: { findMany: jest.fn().mockResolvedValue(admins) },
    payment: { findUnique: jest.fn().mockResolvedValue({ appointmentId: 'appt1' }) },
  };
  const notifications = { create: jest.fn().mockResolvedValue(null) };
  const service = new AdminAlertsService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { service, prisma, notifications };
}

describe('AdminAlertsService', () => {
  it('notifies every active admin with a per-payment dedupe key', async () => {
    const { service, prisma, notifications } = setup([{ id: 'a1' }, { id: 'a2' }]);
    await service.notifyAdmins(AdminAlertKind.REFUND_FAILED, 'pay1', 'msg');

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { role: 'ADMIN', isActive: true } }),
    );
    expect(notifications.create).toHaveBeenCalledTimes(2);
    expect(notifications.create).toHaveBeenCalledWith(
      'a1',
      expect.objectContaining({
        dedupeKey: 'admin:refund-failed:pay1',
        type: 'SYSTEM',
        body: 'msg',
        data: { paymentId: 'pay1', appointmentId: 'appt1' },
      }),
    );
  });

  it('never throws (best effort after commit)', async () => {
    const { service, notifications } = setup([{ id: 'a1' }]);
    notifications.create.mockRejectedValue(new Error('db down'));
    await expect(
      service.notifyAdmins(AdminAlertKind.EXTERNAL_REFUND, 'pay1', 'msg'),
    ).resolves.toBeUndefined();
  });

  it('parses the payment id back from the stored key', () => {
    expect(paymentIdFromAlertKey('admin:refund-failed:pay1:a1')).toBe('pay1');
    expect(paymentIdFromAlertKey('appt-confirmed:x:u1')).toBeNull();
  });
});
