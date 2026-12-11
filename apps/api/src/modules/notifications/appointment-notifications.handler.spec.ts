import { AppointmentStatus } from '@prisma/client';
import { AppointmentNotificationsHandler } from './appointment-notifications.handler';
import { DomainEvent } from './notification-events';

const START = new Date('2026-12-20T02:00:00Z'); // 09:00 in Ho Chi Minh

function appointment(status: AppointmentStatus) {
  return {
    id: 'a1',
    code: 'MB-0001',
    status,
    priceAtBooking: 200000,
    cancelReason: null,
    cancelledById: null,
    slot: { startAt: START, endAt: new Date(START.getTime() + 30 * 60_000) },
    patient: { user: { id: 'u-pat', email: 'p@example.com', fullName: 'Nguyễn An' } },
    doctor: {
      title: 'ThS. BS',
      user: { id: 'u-doc', fullName: 'Trần Bình' },
      specialty: { name: 'Tim mạch' },
    },
  };
}

function setup(status: AppointmentStatus = AppointmentStatus.CONFIRMED) {
  const prisma = {
    appointment: { findUnique: jest.fn().mockResolvedValue(appointment(status)) },
    payment: {
      findUnique: jest.fn(),
      aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }),
    },
  };
  const config = {
    get: (k: string) =>
      ({
        CLINIC_TIMEZONE: 'Asia/Ho_Chi_Minh',
        CLINIC_ADDRESS: '123 Nguyễn Huệ',
        APP_URL: 'http://localhost:3000',
      })[k],
  };
  const notifications = { create: jest.fn().mockResolvedValue({}) };
  const emails = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const queue = { add: jest.fn().mockResolvedValue({}), remove: jest.fn().mockResolvedValue(1) };
  const handler = new AppointmentNotificationsHandler(
    prisma as never,
    config as never,
    notifications as never,
    emails as never,
    queue as never,
  );
  return { handler, prisma, notifications, emails, queue };
}

describe('AppointmentNotificationsHandler', () => {
  it('on confirm: notifies patient and doctor, emails an .ics, schedules both reminders', async () => {
    const { handler, notifications, emails, queue } = setup();
    await handler.handle(
      { event: DomainEvent.APPOINTMENT_CONFIRMED, appointmentId: 'a1' },
      new Date('2026-12-11T00:00:00Z'),
    );
    expect(notifications.create).toHaveBeenCalledTimes(2);
    expect(notifications.create.mock.calls.map((c) => c[0])).toEqual(['u-pat', 'u-doc']);
    const [job, entityId] = emails.enqueue.mock.calls[0];
    expect(entityId).toBe('a1');
    expect(job.template).toBe('appointment-confirmed');
    expect(job.props.startAtText).toContain('09:00');
    expect(job.props.amountText).toBe('200.000 ₫');
    expect(job.attachments[0].content).toContain('DTSTART:20261220T020000Z');
    expect(queue.add.mock.calls.map((c) => [c[2].jobId, c[2].delay])).toEqual([
      ['reminder:24h:a1', START.getTime() - 24 * 3600_000 - Date.parse('2026-12-11T00:00:00Z')],
      ['reminder:2h:a1', START.getTime() - 2 * 3600_000 - Date.parse('2026-12-11T00:00:00Z')],
    ]);
  });

  it('skips reminders whose moment already passed', async () => {
    const { handler, queue } = setup();
    await handler.onConfirmed('a1', new Date(START.getTime() - 3 * 3600_000));
    expect(queue.add.mock.calls.map((c) => c[2].jobId)).toEqual(['reminder:2h:a1']);
  });

  it('does nothing for an appointment that is no longer confirmed', async () => {
    const { handler, notifications, emails, queue } = setup(AppointmentStatus.CANCELLED);
    await handler.onConfirmed('a1');
    await handler.remind({ appointmentId: 'a1', kind: '24h' }, new Date('2026-12-19T02:00:00Z'));
    expect(notifications.create).not.toHaveBeenCalled();
    expect(emails.enqueue).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('reminder sends once per kind and not after the start', async () => {
    const { handler, emails } = setup();
    await handler.remind({ appointmentId: 'a1', kind: '2h' }, new Date('2026-12-20T00:00:00Z'));
    expect(emails.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'appointment-reminder',
        props: expect.objectContaining({ hoursBefore: 2 }),
      }),
      'a1-2h',
    );
    emails.enqueue.mockClear();
    await handler.remind({ appointmentId: 'a1', kind: '2h' }, new Date(START.getTime() + 1));
    expect(emails.enqueue).not.toHaveBeenCalled();
  });

  it('skips a stale 24h reminder once the 2h window has begun', async () => {
    const { handler, emails, notifications } = setup();
    await handler.remind(
      { appointmentId: 'a1', kind: '24h' },
      new Date(START.getTime() - 3600_000),
    );
    expect(emails.enqueue).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('on cancel: removes reminder jobs and mentions the refund', async () => {
    const { handler, prisma, queue, emails } = setup(AppointmentStatus.CANCELLED);
    prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: 200000 } });
    await handler.handle({ event: DomainEvent.APPOINTMENT_CANCELLED, appointmentId: 'a1' });
    expect(queue.remove.mock.calls.map((c) => c[0])).toEqual(['reminder:24h:a1', 'reminder:2h:a1']);
    expect(emails.enqueue.mock.calls[0][0].props.refundText).toContain('200.000 ₫');
  });

  it('apologises by email for a conflict refund, but not for a cancellation refund', async () => {
    const { handler, prisma, emails, notifications } = setup();
    prisma.payment.findUnique.mockResolvedValue({
      status: 'REFUND_PENDING',
      amount: 200000,
      failureReason: 'SLOT_CONFLICT',
      appointmentId: 'a1',
    });
    await handler.onRefundRequested('p1');
    expect(emails.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ template: 'booking-conflict' }),
      'p1',
    );

    emails.enqueue.mockClear();
    notifications.create.mockClear();
    prisma.payment.findUnique.mockResolvedValue({
      status: 'REFUND_PENDING',
      amount: 200000,
      failureReason: 'PATIENT_CANCELLED',
      appointmentId: 'a1',
    });
    await handler.onRefundRequested('p1');
    expect(emails.enqueue).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });
});
