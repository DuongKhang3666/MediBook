import type {
  CompleteAppointmentInput,
  DoctorAppointmentsQuery,
  PaginationMeta,
  StaffAppointment,
} from '@medibook/shared';
import { apiFetch, apiFetchEnvelope } from '@/lib/api-client';
import { toQueryString } from '@/lib/query-string';

const action = (id: string, name: string, body?: unknown) =>
  apiFetch<StaffAppointment>(`/doctor/appointments/${encodeURIComponent(id)}/${name}`, {
    method: 'PATCH',
    body: body ?? {},
  });

export const doctorAppointmentsApi = {
  list: (query: Partial<DoctorAppointmentsQuery>) =>
    apiFetchEnvelope<{ data: StaffAppointment[]; meta: PaginationMeta }>(
      `/doctor/appointments${toQueryString(query)}`,
    ),
  checkIn: (id: string) => action(id, 'check-in'),
  complete: (id: string, input: CompleteAppointmentInput) => action(id, 'complete', input),
  noShow: (id: string) => action(id, 'no-show'),
};

export const doctorAppointmentKeys = {
  all: ['doctor-appointments'] as const,
  list: (query: Partial<DoctorAppointmentsQuery>) => ['doctor-appointments', query] as const,
};
