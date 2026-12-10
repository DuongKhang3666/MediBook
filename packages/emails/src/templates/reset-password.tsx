import type { EmailTemplateProps } from '../types';
import { Layout } from './layout';
import { ActionEmailBody } from './action-button';

export const resetPasswordSubject = 'Đặt lại mật khẩu MediBook';

export function ResetPassword({
  fullName,
  resetUrl,
  expiresInMinutes,
}: EmailTemplateProps['reset-password']) {
  return (
    <Layout previewText="Yêu cầu đặt lại mật khẩu tài khoản MediBook của bạn">
      <ActionEmailBody
        fullName={fullName}
        intro="Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản MediBook của bạn. Vui lòng nhấn nút bên dưới để tạo mật khẩu mới."
        buttonLabel="Đặt lại mật khẩu"
        url={resetUrl}
        expiryText={`Liên kết có hiệu lực trong ${expiresInMinutes} phút.`}
        closing="Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này. Mật khẩu của bạn sẽ không thay đổi."
      />
    </Layout>
  );
}
