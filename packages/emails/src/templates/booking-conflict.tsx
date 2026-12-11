import { Text } from '@react-email/components';
import type { EmailTemplateProps } from '../types';
import { Layout } from './layout';
import { CtaButton, DetailRows, Greeting, paragraphStyle } from './appointment-parts';

export const bookingConflictSubject = 'Xin lỗi, lịch hẹn của bạn chưa thể xác nhận';

export function BookingConflict({
  fullName,
  doctorName,
  startAtText,
  amountText,
  reasonText,
  doctorsUrl,
}: EmailTemplateProps['booking-conflict']) {
  return (
    <Layout previewText="Lịch hẹn của bạn chưa thể xác nhận, chúng tôi đã ghi nhận khoản thanh toán">
      <Greeting fullName={fullName} />
      <Text style={paragraphStyle}>
        {`Xin lỗi bạn, lịch hẹn khám chưa thể xác nhận vì ${reasonText}.`}
      </Text>
      <DetailRows
        rows={[
          { label: 'Bác sĩ', value: doctorName },
          { label: 'Thời gian', value: startAtText },
          { label: 'Số tiền', value: amountText },
        ]}
      />
      <Text style={paragraphStyle}>
        Số tiền bạn đã thanh toán sẽ được hoàn lại tự động. Bạn có thể chọn khung giờ khác để đặt
        lịch lại.
      </Text>
      <CtaButton href={doctorsUrl}>Chọn khung giờ khác</CtaButton>
    </Layout>
  );
}
