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
};

describe('renderEmail', () => {
  it('lists every template', () => {
    expect([...EMAIL_TEMPLATES].sort()).toEqual([
      'doctor-invite',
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
});
