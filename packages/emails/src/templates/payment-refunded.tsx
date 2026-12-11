import { Text } from '@react-email/components';
import type { EmailTemplateProps } from '../types';
import { Layout } from './layout';
import { DetailRows, Greeting, paragraphStyle } from './appointment-parts';

export const paymentRefundedSubject = 'Đã hoàn tiền cho lịch hẹn';

export function PaymentRefunded({
  fullName,
  appointmentCode,
  amountText,
  providerName,
}: EmailTemplateProps['payment-refunded']) {
  return (
    <Layout previewText={`Đã hoàn tiền cho lịch hẹn ${appointmentCode}`}>
      <Greeting fullName={fullName} />
      <Text style={paragraphStyle}>
        Chúng tôi đã hoàn tiền cho lịch hẹn của bạn. Thông tin chi tiết như sau:
      </Text>
      <DetailRows
        rows={[
          { label: 'Mã lịch hẹn', value: appointmentCode },
          { label: 'Số tiền hoàn', value: amountText },
          { label: 'Cổng thanh toán', value: providerName },
        ]}
      />
      <Text style={paragraphStyle}>
        Tuỳ theo ngân hàng hoặc đơn vị thanh toán của bạn, số tiền có thể mất vài ngày làm việc để
        hiển thị trong tài khoản.
      </Text>
    </Layout>
  );
}
