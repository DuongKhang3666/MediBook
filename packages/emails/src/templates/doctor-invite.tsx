import type { EmailTemplateProps } from '../types';
import { Layout } from './layout';
import { ActionEmailBody } from './action-button';

export const doctorInviteSubject = 'Lời mời tham gia MediBook với vai trò bác sĩ';

export function DoctorInvite({
  fullName,
  acceptUrl,
  expiresInHours,
}: EmailTemplateProps['doctor-invite']) {
  return (
    <Layout previewText="Quản trị viên đã tạo tài khoản bác sĩ MediBook cho bạn">
      <ActionEmailBody
        fullName={fullName}
        intro="Quản trị viên MediBook đã tạo tài khoản bác sĩ cho bạn. Vui lòng nhấn nút bên dưới để thiết lập mật khẩu và bắt đầu sử dụng tài khoản."
        buttonLabel="Thiết lập mật khẩu"
        url={acceptUrl}
        expiryText={`Liên kết có hiệu lực trong ${expiresInHours} giờ.`}
      />
    </Layout>
  );
}
