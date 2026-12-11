import { Text } from '@react-email/components';
import type { EmailTemplateProps } from '../types';
import { Layout } from './layout';
import { CtaButton, DetailRows, Greeting, paragraphStyle } from './appointment-parts';

export const appointmentReminderSubject = 'Nhắc lịch khám';

export function AppointmentReminder({
  fullName,
  appointmentCode,
  doctorName,
  startAtText,
  hoursBefore,
  clinicAddress,
  appointmentUrl,
}: EmailTemplateProps['appointment-reminder']) {
  const when = hoursBefore === 24 ? 'ngày mai' : 'sau khoảng 2 giờ nữa';
  return (
    <Layout previewText={`Bạn có lịch khám ${when}`}>
      <Greeting fullName={fullName} />
      <Text style={paragraphStyle}>Bạn có lịch khám {when}. Thông tin chi tiết như sau:</Text>
      <DetailRows
        rows={[
          { label: 'Mã lịch hẹn', value: appointmentCode },
          { label: 'Bác sĩ', value: doctorName },
          { label: 'Thời gian', value: startAtText },
          { label: 'Địa chỉ', value: clinicAddress },
        ]}
      />
      <Text style={paragraphStyle}>Vui lòng có mặt trước giờ khám 15 phút. Hẹn gặp bạn!</Text>
      <CtaButton href={appointmentUrl}>Xem lịch hẹn</CtaButton>
    </Layout>
  );
}
