import { Text } from '@react-email/components';
import type { EmailTemplateProps } from '../types';
import { Layout } from './layout';
import { CtaButton, DetailRows, Greeting, paragraphStyle } from './appointment-parts';

export const appointmentCancelledSubject = 'Lịch hẹn đã bị huỷ';

export function AppointmentCancelled({
  fullName,
  appointmentCode,
  doctorName,
  startAtText,
  reasonText,
  refundText,
  appointmentUrl,
}: EmailTemplateProps['appointment-cancelled']) {
  return (
    <Layout previewText={`Lịch hẹn ${appointmentCode} đã bị huỷ`}>
      <Greeting fullName={fullName} />
      <Text style={paragraphStyle}>Rất tiếc, lịch hẹn khám của bạn đã bị huỷ.</Text>
      <DetailRows
        rows={[
          { label: 'Mã lịch hẹn', value: appointmentCode },
          { label: 'Bác sĩ', value: doctorName },
          { label: 'Thời gian', value: startAtText },
        ]}
      />
      {reasonText !== null ? <Text style={paragraphStyle}>{`Lý do: ${reasonText}`}</Text> : null}
      {refundText !== null ? <Text style={paragraphStyle}>{refundText}</Text> : null}
      <CtaButton href={appointmentUrl}>Xem chi tiết</CtaButton>
    </Layout>
  );
}
