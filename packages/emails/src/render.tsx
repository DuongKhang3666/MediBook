import { render } from '@react-email/render';
import type { ReactElement } from 'react';
import type { EmailMessage, EmailTemplate, EmailTemplateProps } from './types';
import { DoctorInvite, doctorInviteSubject } from './templates/doctor-invite';
import { ResetPassword, resetPasswordSubject } from './templates/reset-password';
import { VerifyEmail, verifyEmailSubject } from './templates/verify-email';
import {
  AppointmentConfirmed,
  appointmentConfirmedSubject,
} from './templates/appointment-confirmed';
import { AppointmentReminder, appointmentReminderSubject } from './templates/appointment-reminder';
import {
  AppointmentCancelled,
  appointmentCancelledSubject,
} from './templates/appointment-cancelled';
import { PaymentRefunded, paymentRefundedSubject } from './templates/payment-refunded';
import { BookingConflict, bookingConflictSubject } from './templates/booking-conflict';

export const EMAIL_TEMPLATES: readonly EmailTemplate[] = [
  'verify-email',
  'reset-password',
  'doctor-invite',
  'appointment-confirmed',
  'appointment-reminder',
  'appointment-cancelled',
  'payment-refunded',
  'booking-conflict',
] as const;

interface TemplateDefinition<T extends EmailTemplate> {
  subject: string;
  element: (props: EmailTemplateProps[T]) => ReactElement;
}

const registry: { [T in EmailTemplate]: TemplateDefinition<T> } = {
  'verify-email': { subject: verifyEmailSubject, element: (p) => <VerifyEmail {...p} /> },
  'reset-password': { subject: resetPasswordSubject, element: (p) => <ResetPassword {...p} /> },
  'doctor-invite': { subject: doctorInviteSubject, element: (p) => <DoctorInvite {...p} /> },
  'appointment-confirmed': {
    subject: appointmentConfirmedSubject,
    element: (p) => <AppointmentConfirmed {...p} />,
  },
  'appointment-reminder': {
    subject: appointmentReminderSubject,
    element: (p) => <AppointmentReminder {...p} />,
  },
  'appointment-cancelled': {
    subject: appointmentCancelledSubject,
    element: (p) => <AppointmentCancelled {...p} />,
  },
  'payment-refunded': {
    subject: paymentRefundedSubject,
    element: (p) => <PaymentRefunded {...p} />,
  },
  'booking-conflict': {
    subject: bookingConflictSubject,
    element: (p) => <BookingConflict {...p} />,
  },
};

/** Renders a template to Vietnamese subject, HTML and plain text. */
export async function renderEmail<T extends EmailTemplate>(
  template: T,
  props: EmailTemplateProps[T],
): Promise<EmailMessage> {
  const definition = registry[template];
  const element = definition.element(props);
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { subject: definition.subject, html, text };
}
