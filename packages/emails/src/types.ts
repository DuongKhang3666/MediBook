export interface EmailMessage {
  subject: string;
  html: string;
  text: string;
}

export interface EmailTemplateProps {
  'verify-email': { fullName: string; verifyUrl: string; expiresInHours: number };
  'reset-password': { fullName: string; resetUrl: string; expiresInMinutes: number };
  'doctor-invite': { fullName: string; acceptUrl: string; expiresInHours: number };
}

export type EmailTemplate = keyof EmailTemplateProps;
