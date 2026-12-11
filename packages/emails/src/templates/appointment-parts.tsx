import { Button, Text } from '@react-email/components';
import type { CSSProperties, ReactNode } from 'react';
import { BRAND_COLOR } from './layout';

export const paragraphStyle: CSSProperties = {
  margin: '0 0 16px',
  fontSize: '16px',
  lineHeight: '24px',
};

const labelStyle: CSSProperties = {
  padding: '6px 12px 6px 0',
  fontSize: '14px',
  lineHeight: '20px',
  color: '#6b7280',
  verticalAlign: 'top',
  whiteSpace: 'nowrap',
};

const valueStyle: CSSProperties = {
  padding: '6px 0',
  fontSize: '15px',
  lineHeight: '22px',
  fontWeight: 600,
  verticalAlign: 'top',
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

/** Greeting by name, as in the other non-verification templates. */
export function Greeting({ fullName }: { fullName: string }) {
  return <Text style={paragraphStyle}>{`Xin chào ${fullName},`}</Text>;
}

/** Two-column table of label/value rows. Rows are rendered as given, so callers filter nulls. */
export function DetailRows({ rows }: { rows: { label: string; value: string }[] }) {
  return (
    <table
      role="presentation"
      cellPadding={0}
      cellSpacing={0}
      style={{ margin: '8px 0 16px', borderCollapse: 'collapse' }}
    >
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <td style={labelStyle}>{row.label}</td>
            <td style={valueStyle}>{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function CtaButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Text style={{ margin: '24px 0', textAlign: 'center' }}>
      <Button href={href} style={buttonStyle}>
        {children}
      </Button>
    </Text>
  );
}
