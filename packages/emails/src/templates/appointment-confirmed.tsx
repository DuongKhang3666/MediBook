import { Text } from '@react-email/components';
import type { EmailTemplateProps } from '../types';
import { Layout } from './layout';
import { CtaButton, DetailRows, Greeting, paragraphStyle } from './appointment-parts';

export const appointmentConfirmedSubject = 'Lịch hẹn của bạn đã được xác nhận';

export function AppointmentConfirmed({
  fullName,
  appointmentCode,
  doctorName,
  specialtyName,
  startAtText,
  clinicAddress,
  amountText,
  appointmentUrl,
}: EmailTemplateProps['appointment-confirmed']) {
  return (
    <Layout previewText={`Lịch hẹn ${appointmentCode} đã được xác nhận`}>
      <Greeting fullName={fullName} />
      <Text style={paragraphStyle}>
        Lịch hẹn khám của bạn đã được xác nhận. Thông tin chi tiết như sau:
      </Text>
      <DetailRows
        rows={[
          { label: 'Mã lịch hẹn', value: appointmentCode },
          { label: 'Bác sĩ', value: doctorName },
          { label: 'Chuyên khoa', value: specialtyName },
          { label: 'Thời gian', value: startAtText },
          { label: 'Địa chỉ', value: clinicAddress },
          { label: 'Đã thanh toán', value: amountText },
        ]}
      />
      <Text style={paragraphStyle}>
        Vui lòng có mặt trước giờ khám 15 phút và mang theo giấy tờ tùy thân cùng thẻ bảo hiểm y tế
        (nếu có).
      </Text>
      <Text style={paragraphStyle}>
        Tệp lịch (.ics) đính kèm email này giúp bạn thêm lịch hẹn vào ứng dụng lịch trên thiết bị.
      </Text>
      <CtaButton href={appointmentUrl}>Xem lịch hẹn</CtaButton>
    </Layout>
  );
}
