import type {
  DoctorDetail,
  DoctorProfileUpdateInput,
  ScheduleException,
  ScheduleExceptionCreateInput,
  WeeklyShift,
} from '@medibook/shared';
import { apiFetch } from '@/lib/api-client';

export const doctorScheduleApi = {
  weekly: async () => (await apiFetch<{ shifts: WeeklyShift[] }>('/doctor/schedule/weekly')).shifts,
  saveWeekly: async (shifts: WeeklyShift[]) =>
    (
      await apiFetch<{ shifts: WeeklyShift[] }>('/doctor/schedule/weekly', {
        method: 'PUT',
        body: { shifts },
      })
    ).shifts,
  exceptions: () => apiFetch<ScheduleException[]>('/doctor/schedule/exceptions'),
  addException: (input: ScheduleExceptionCreateInput) =>
    apiFetch<ScheduleException>('/doctor/schedule/exceptions', { method: 'POST', body: input }),
  removeException: (id: string) =>
    apiFetch<void>(`/doctor/schedule/exceptions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  profile: () => apiFetch<DoctorDetail>('/doctor/profile'),
  updateProfile: (input: DoctorProfileUpdateInput) =>
    apiFetch<DoctorDetail>('/doctor/profile', { method: 'PATCH', body: input }),
};

export const doctorScheduleKeys = {
  weekly: ['doctor', 'schedule', 'weekly'] as const,
  exceptions: ['doctor', 'schedule', 'exceptions'] as const,
  profile: ['doctor', 'profile'] as const,
};
