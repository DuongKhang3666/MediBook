import { describe, expect, it } from 'vitest';
import { EMAIL_TEMPLATES, renderEmail } from './render';
import type { EmailTemplate, EmailTemplateProps } from './types';

const samples: {
  [T in EmailTemplate]: { template: T; props: EmailTemplateProps[T]; url: string; subject: string };
} = {
  'verify-email': {
    template: 'verify-email',
    props: {
      fullName: 'Nguyễn An',
      verifyUrl: 'http://localhost:3000/verify-email?token=abc123',
      expiresInHours: 24,
    },
    url: 'http://localhost:3000/verify-email?token=abc123',
    subject: 'Xác thực email tài khoản MediBook',
  },
  'reset-password': {
    template: 'reset-password',
    props: {
      fullName: 'Trần Bình',
      resetUrl: 'http://localhost:3000/reset-password?token=def456',
      expiresInMinutes: 60,
    },
    url: 'http://localhost:3000/reset-password?token=def456',
    subject: 'Đặt lại mật khẩu MediBook',
  },
  'doctor-invite': {
    template: 'doctor-invite',
    props: {
      fullName: 'Lê Chi',
      acceptUrl: 'http://localhost:3000/accept-invite?token=ghi789',
      expiresInHours: 72,
    },
    url: 'http://localhost:3000/accept-invite?token=ghi789',
    subject: 'Lời mời tham gia MediBook với vai trò bác sĩ',
  },
  'appointment-confirmed': {
    template: 'appointment-confirmed',
    props: {
      fullName: 'Phạm Dung',
      appointmentCode: 'MB-240501-0001',
      doctorName: 'BS. Võ Minh Tâm',
      specialtyName: 'Nội tổng quát',
      startAtText: '08:30, Thứ Hai 01/05/2028',
      clinicAddress: '12 Đường Lê Lợi, Quận 1, TP. Hồ Chí Minh',
      amountText: '200.000 ₫',
      appointmentUrl: 'http://localhost:3000/me/appointments/apt_1',
    },
    url: 'http://localhost:3000/me/appointments/apt_1',
    subject: 'Lịch hẹn của bạn đã được xác nhận',
  },
  'appointment-reminder': {
    template: 'appointment-reminder',
    props: {
      fullName: 'Hoàng Em',
      appointmentCode: 'MB-240501-0002',
      doctorName: 'BS. Đặng Thu Hà',
      startAtText: '14:00, Thứ Ba 02/05/2028',
      hoursBefore: 24,
      clinicAddress: '45 Nguyễn Trãi, Quận 5, TP. Hồ Chí Minh',
      appointmentUrl: 'http://localhost:3000/me/appointments/apt_2',
    },
    url: 'http://localhost:3000/me/appointments/apt_2',
    subject: 'Nhắc lịch khám',
  },
  'appointment-cancelled': {
    template: 'appointment-cancelled',
    props: {
      fullName: 'Lý Phúc',
      appointmentCode: 'MB-240501-0003',
      doctorName: 'BS. Bùi Quang Huy',
      startAtText: '09:00, Thứ Tư 03/05/2028',
      reasonText: 'bác sĩ có việc đột xuất',
      refundText: 'Số tiền 200.000 ₫ sẽ được hoàn lại trong vài ngày làm việc.',
      appointmentUrl: 'http://localhost:3000/me/appointments/apt_3',
    },
    url: 'http://localhost:3000/me/appointments/apt_3',
    subject: 'Lịch hẹn đã bị huỷ',
  },
  'payment-refunded': {
    template: 'payment-refunded',
    props: {
      fullName: 'Ngô Giang',
      appointmentCode: 'MB-240501-0004',
      amountText: '300.000 ₫',
      providerName: 'VNPay',
    },
    // payment-refunded has no link; the appointment code is the value to check instead.
    url: 'MB-240501-0004',
    subject: 'Đã hoàn tiền cho lịch hẹn',
  },
  'booking-conflict': {
    template: 'booking-conflict',
    props: {
      fullName: 'Đỗ Hạnh',
      doctorName: 'BS. Trịnh Bảo Ngọc',
      startAtText: '10:30, Thứ Năm 04/05/2028',
      amountText: '250.000 ₫',
      reasonText: 'khung giờ này vừa có người khác đặt',
      doctorsUrl: 'http://localhost:3000/doctors',
    },
    url: 'http://localhost:3000/doctors',
    subject: 'Xin lỗi, lịch hẹn của bạn chưa thể xác nhận',
  },
};

describe('renderEmail', () => {
  it('lists every template', () => {
    expect([...EMAIL_TEMPLATES].sort()).toEqual([
      'appointment-cancelled',
      'appointment-confirmed',
      'appointment-reminder',
      'booking-conflict',
      'doctor-invite',
      'payment-refunded',
      'reset-password',
      'verify-email',
    ]);
  });

  for (const sample of Object.values(samples)) {
    describe(sample.template, () => {
      it('renders the Vietnamese subject', async () => {
        const message = await renderEmail(sample.template, sample.props as never);
        expect(message.subject).toBe(sample.subject);
      });

      it('contains the URL in html and text', async () => {
        const message = await renderEmail(sample.template, sample.props as never);
        expect(message.html).toContain(sample.url);
        expect(message.text).toContain(sample.url);
      });

      it('escapes fullName in html', async () => {
        const message = await renderEmail(sample.template, {
          ...sample.props,
          fullName: '<b>x</b>',
        } as never);
        expect(message.html).not.toContain('<b>x</b>');
        if (sample.template === 'verify-email') {
          // Unverified, user-typed name is never echoed into the verification email.
          expect(message.html).not.toContain('&lt;b&gt;x&lt;/b&gt;');
          expect(message.text).not.toContain('<b>x</b>');
        } else {
          expect(message.html).toContain('&lt;b&gt;x&lt;/b&gt;');
        }
      });
    });
  }

  it('shows the appointment code, time and doctor in confirmation', async () => {
    const message = await renderEmail(
      'appointment-confirmed',
      samples['appointment-confirmed'].props,
    );
    expect(message.html).toContain('MB-240501-0001');
    expect(message.html).toContain('08:30, Thứ Hai 01/05/2028');
    expect(message.text).toContain('MB-240501-0001');
    expect(message.text).toContain('08:30, Thứ Hai 01/05/2028');
    expect(message.text).toContain('BS. Võ Minh Tâm');
  });

  it('words the reminder by hoursBefore', async () => {
    const base = samples['appointment-reminder'].props;
    const tomorrow = await renderEmail('appointment-reminder', { ...base, hoursBefore: 24 });
    const soon = await renderEmail('appointment-reminder', { ...base, hoursBefore: 2 });
    expect(tomorrow.text).toContain('ngày mai');
    expect(tomorrow.text).not.toContain('2 giờ nữa');
    expect(soon.text).toContain('sau khoảng 2 giờ nữa');
    expect(soon.text).not.toContain('ngày mai');
    expect(soon.text).toContain('14:00, Thứ Ba 02/05/2028');
  });

  it('shows the reason and refund paragraphs only when they are set', async () => {
    const base = samples['appointment-cancelled'].props;
    const full = await renderEmail('appointment-cancelled', base);
    expect(full.text).toContain('Lý do: bác sĩ có việc đột xuất');
    expect(full.text).toContain('Số tiền 200.000 ₫ sẽ được hoàn lại');

    const bare = await renderEmail('appointment-cancelled', {
      ...base,
      reasonText: null,
      refundText: null,
    });
    expect(bare.text).not.toContain('Lý do');
    expect(bare.text).not.toContain('hoàn lại');
    expect(bare.text).toContain('MB-240501-0003');
    expect(bare.text).toContain('09:00, Thứ Tư 03/05/2028');
  });

  it('renders refund and conflict details', async () => {
    const refund = await renderEmail('payment-refunded', samples['payment-refunded'].props);
    expect(refund.text).toContain('MB-240501-0004');
    expect(refund.text).toContain('300.000 ₫');
    expect(refund.text).toContain('VNPay');

    const conflict = await renderEmail('booking-conflict', samples['booking-conflict'].props);
    expect(conflict.text).toContain('vì khung giờ này vừa có người khác đặt');
    expect(conflict.text).toContain('10:30, Thứ Năm 04/05/2028');
    expect(conflict.text).toContain('250.000 ₫');
  });
});
