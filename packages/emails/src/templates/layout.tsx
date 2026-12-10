import { Body, Container, Head, Hr, Html, Preview, Section, Text } from '@react-email/components';
import type { CSSProperties, ReactNode } from 'react';

export const BRAND_COLOR = '#0866b3';

const bodyStyle: CSSProperties = {
  margin: 0,
  padding: '24px 0',
  backgroundColor: '#f4f6f8',
  fontFamily: 'Arial, Helvetica, sans-serif',
  color: '#1f2937',
};

const containerStyle: CSSProperties = {
  maxWidth: '560px',
  width: '100%',
  margin: '0 auto',
  padding: '0 16px',
  boxSizing: 'border-box',
};

const cardStyle: CSSProperties = {
  backgroundColor: '#ffffff',
  borderRadius: '8px',
  padding: '24px',
};

const headerStyle: CSSProperties = {
  backgroundColor: BRAND_COLOR,
  color: '#ffffff',
  borderRadius: '8px 8px 0 0',
  padding: '16px 24px',
  fontSize: '20px',
  fontWeight: 700,
};

const footerTextStyle: CSSProperties = {
  margin: '4px 0',
  fontSize: '12px',
  lineHeight: '18px',
  color: '#6b7280',
};

interface LayoutProps {
  previewText: string;
  children: ReactNode;
}

/** Shared frame for every MediBook email: brand header, content card and footer. */
export function Layout({ previewText, children }: LayoutProps) {
  return (
    <Html lang="vi">
      <Head />
      <Preview>{previewText}</Preview>
      <Body style={bodyStyle}>
        <Container style={containerStyle}>
          <Section style={headerStyle}>MediBook</Section>
          <Section style={cardStyle}>{children}</Section>
          <Section style={{ padding: '16px 24px' }}>
            <Hr style={{ borderColor: '#e5e7eb', margin: '0 0 12px' }} />
            <Text style={footerTextStyle}>Email này được gửi tự động, vui lòng không trả lời.</Text>
            <Text style={footerTextStyle}>
              Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này.
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
