import type { Metadata } from 'next';
import { ExceptionsManager } from '@/features/doctor-schedule/components/exceptions-manager';
import { ProfileSettingsForm } from '@/features/doctor-schedule/components/profile-settings-form';
import { WeeklyScheduleEditor } from '@/features/doctor-schedule/components/weekly-schedule-editor';

export const metadata: Metadata = { title: 'Lịch làm việc' };

export default function DoctorSchedulePage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Lịch làm việc</h1>
      <WeeklyScheduleEditor />
      <ExceptionsManager />
      <ProfileSettingsForm />
    </div>
  );
}
