import { Button, Link, Text } from '@react-email/components';
import type { CSSProperties } from 'react';
import { BRAND_COLOR } from './layout';

const paragraphStyle: CSSProperties = {
  margin: '0 0 16px',
  fontSize: '16px',
  lineHeight: '24px',
};

const buttonStyle: CSSProperties = {
  backgroundColor: BRAND_COLOR,
  color: '#ffffff',
  borderRadius: '6px',
  padding: '12px 24px',
  fontSize: '16px',
  fontWeight: 700,
  textDecoration: 'none',
  display: 'inline-block',
};

const fallbackStyle: CSSProperties = {
  margin: '16px 0 0',
  fontSize: '13px',
  lineHeight: '20px',
  color: '#6b7280',
  wordBreak: 'break-all',
};

interface ActionButtonProps {
  /** Omitted when the name is unverified user input (see verify-email). */
  fullName?: string;
  intro: string;
  buttonLabel: string;
  url: string;
  expiryText: string;
  closing?: string;
}

/**
 * Greeting, explanation, a prominent CTA button, the raw URL as a fallback and the expiry line.
 * Used by all three templates so they share one structure.
 */
export function ActionEmailBody({
  fullName,
  intro,
  buttonLabel,
  url,
  expiryText,
  closing,
}: ActionButtonProps) {
  return (
    <>
      <Text style={paragraphStyle}>{fullName ? `Xin chào ${fullName},` : 'Xin chào,'}</Text>
      <Text style={paragraphStyle}>{intro}</Text>
      <Text style={{ margin: '24px 0', textAlign: 'center' }}>
        <Button href={url} style={buttonStyle}>
          {buttonLabel}
        </Button>
      </Text>
      <Text style={paragraphStyle}>{expiryText}</Text>
      {closing ? <Text style={paragraphStyle}>{closing}</Text> : null}
      <Text style={fallbackStyle}>
        Nếu nút không hoạt động, vui lòng sao chép và dán đường dẫn sau vào trình duyệt:
        <br />
        <Link href={url} style={{ color: BRAND_COLOR }}>
          {url}
        </Link>
      </Text>
    </>
  );
}
