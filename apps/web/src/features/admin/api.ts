import type {
  AdminAppointmentsQuery,
  AdminDoctor,
  AdminDoctorCreateInput,
  AdminDoctorListQuery,
  AdminDoctorUpdateInput,
  AdminPayment,
  AdminPaymentsQuery,
  AdminRefundInput,
  AdminSpecialty,
  AdminUser,
  AdminUserListQuery,
  AuditLog,
  AuditLogQuery,
  CancelAppointmentInput,
  CancelAppointmentResponse,
  PaginationMeta,
  RevenuePoint,
  RevenueQuery,
  SpecialtyInput,
  SpecialtyUpdateInput,
  StaffAppointment,
  StatsOverview,
  StatsRangeQuery,
} from '@medibook/shared';
import { apiFetch, apiFetchEnvelope } from '@/lib/api-client';
import { toQueryString } from '@/lib/query-string';

export interface Page<T> {
  data: T[];
  meta: PaginationMeta;
}
const page = <T>(path: string, query: object) =>
  apiFetchEnvelope<Page<T>>(`${path}${toQueryString(query)}`);
const id = (v: string) => encodeURIComponent(v);

export const adminApi = {
  overview: (q: Partial<StatsRangeQuery>) =>
    apiFetch<StatsOverview>(`/admin/stats/overview${toQueryString(q)}`),
  revenue: (q: Partial<RevenueQuery>) =>
    apiFetch<RevenuePoint[]>(`/admin/stats/revenue${toQueryString(q)}`),

  specialties: () => apiFetch<AdminSpecialty[]>('/admin/specialties'),
  createSpecialty: (body: SpecialtyInput) =>
    apiFetch<AdminSpecialty>('/admin/specialties', { method: 'POST', body }),
  updateSpecialty: (sid: string, body: SpecialtyUpdateInput) =>
    apiFetch<AdminSpecialty>(`/admin/specialties/${id(sid)}`, { method: 'PATCH', body }),
  deleteSpecialty: (sid: string) =>
    apiFetch<void>(`/admin/specialties/${id(sid)}`, { method: 'DELETE' }),

  doctors: (q: Partial<AdminDoctorListQuery>) => page<AdminDoctor>('/admin/doctors', q),
  createDoctor: (body: AdminDoctorCreateInput) =>
    apiFetch<AdminDoctor>('/admin/doctors', { method: 'POST', body }),
  updateDoctor: (did: string, body: AdminDoctorUpdateInput) =>
    apiFetch<AdminDoctor>(`/admin/doctors/${id(did)}`, { method: 'PATCH', body }),
  resendInvite: (did: string) =>
    apiFetch<void>(`/admin/doctors/${id(did)}/invite`, { method: 'POST' }),

  users: (q: Partial<AdminUserListQuery>) => page<AdminUser>('/admin/users', q),
  setUserActive: (uid: string, isActive: boolean) =>
    apiFetch<AdminUser>(`/admin/users/${id(uid)}`, { method: 'PATCH', body: { isActive } }),

  appointments: (q: Partial<AdminAppointmentsQuery>) =>
    page<StaffAppointment>('/admin/appointments', q),
  cancelAppointment: (aid: string, body: CancelAppointmentInput) =>
    apiFetch<CancelAppointmentResponse>(`/admin/appointments/${id(aid)}/cancel`, {
      method: 'POST',
      body,
    }),

  payments: (q: Partial<AdminPaymentsQuery>) => page<AdminPayment>('/admin/payments', q),
  refund: (pid: string, body: AdminRefundInput) =>
    apiFetch<AdminPayment>(`/admin/payments/${id(pid)}/refund`, { method: 'POST', body }),

  auditLogs: (q: Partial<AuditLogQuery>) => page<AuditLog>('/admin/audit-logs', q),
};
