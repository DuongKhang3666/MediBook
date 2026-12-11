import type { Metadata } from 'next';
import { AccountPage } from '@/features/account/components/account-page';
import { AccountSection } from '@/features/account/components/account-section';
import { HealthProfileSection } from '@/features/account/components/health-profile-form';

export const metadata: Metadata = { title: 'Tài khoản' };

export default function PatientProfilePage() {
  return (
    <AccountPage title="Tài khoản của tôi">
      <AccountSection
        title="Thông tin sức khoẻ"
        description="Giúp bác sĩ chuẩn bị trước buổi khám. Chỉ bác sĩ có lịch hẹn với bạn mới xem được."
      >
        <HealthProfileSection />
      </AccountSection>
    </AccountPage>
  );
}
