export interface EmailMessage {
  subject: string;
  html: string;
  text: string;
}

export interface EmailTemplateProps {
  'verify-email': { fullName: string; verifyUrl: string; expiresInHours: number };
  'reset-password': { fullName: string; resetUrl: string; expiresInMinutes: number };
  'doctor-invite': { fullName: string; acceptUrl: string; expiresInHours: number };
  // Phase 5: appointment emails. Texts are preformatted by the API (clinic time zone, VND).
  'appointment-confirmed': {
    fullName: string;
    appointmentCode: string;
    doctorName: string;
    specialtyName: string;
    startAtText: string;
    clinicAddress: string;
    amountText: string;
    appointmentUrl: string;
  };
  'appointment-reminder': {
    fullName: string;
    appointmentCode: string;
    doctorName: string;
    startAtText: string;
    /** 24 or 2 */
    hoursBefore: number;
    clinicAddress: string;
    appointmentUrl: string;
  };
  'appointment-cancelled': {
    fullName: string;
    appointmentCode: string;
    doctorName: string;
    startAtText: string;
    /** Why it was cancelled, already in Vietnamese; null when none was given. */
    reasonText: string | null;
    /** e.g. "Số tiền 200.000 ₫ sẽ được hoàn lại…"; null when nothing is refunded. */
    refundText: string | null;
    appointmentUrl: string;
  };
  'payment-refunded': {
    fullName: string;
    appointmentCode: string;
    amountText: string;
    providerName: string;
  };
  /** Apology: the payment arrived but the booking could not be confirmed (SYSTEM_DESIGN 9.3). */
  'booking-conflict': {
    fullName: string;
    doctorName: string;
    startAtText: string;
    amountText: string;
    /** Vietnamese explanation: slot taken / time passed / overlapping appointment. */
    reasonText: string;
    doctorsUrl: string;
  };
}

export type EmailTemplate = keyof EmailTemplateProps;
