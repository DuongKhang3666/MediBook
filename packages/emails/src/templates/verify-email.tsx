import type { EmailTemplateProps } from '../types';
import { Layout } from './layout';
import { ActionEmailBody } from './action-button';

export const verifyEmailSubject = 'Xác thực email tài khoản MediBook';

/**
 * No greeting by name: whoever registered typed it and has not proven they own this
 * inbox, so it must not put attacker-chosen text into a genuine MediBook email.
 */
export function VerifyEmail({ verifyUrl, expiresInHours }: EmailTemplateProps['verify-email']) {
  return (
    <Layout previewText="Xác thực địa chỉ email của bạn để kích hoạt tài khoản MediBook">
      <ActionEmailBody
        intro="Cảm ơn bạn đã đăng ký tài khoản MediBook. Vui lòng đăng nhập rồi nhấn nút bên dưới để xác thực địa chỉ email của bạn. Nếu bạn không đăng ký tài khoản MediBook, hãy bỏ qua email này."
        buttonLabel="Xác thực email"
        url={verifyUrl}
        expiryText={`Liên kết có hiệu lực trong ${expiresInHours} giờ.`}
      />
    </Layout>
  );
}
