import type {
  Appointment,
  CancelAppointmentInput,
  CancelAppointmentResponse,
  CreateReviewInput,
  MyReview,
  HoldRequest,
  HoldResponse,
  MyAppointmentsQuery,
  PaginationMeta,
} from '@medibook/shared';
import { apiFetch, apiFetchEnvelope } from '@/lib/api-client';
import { syncFromServerNow } from '@/lib/server-clock';
import { toSearchParams } from '@/features/catalog/api/catalog-api';

export const appointmentsApi = {
  hold: async (input: HoldRequest): Promise<HoldResponse> => {
    const started = Date.now();
    const res = await apiFetch<HoldResponse>('/appointments/hold', { method: 'POST', body: input });
    syncFromServerNow(res.serverNow, started);
    return res;
  },
  releaseHold: (id: string) =>
    apiFetch<void>(`/appointments/${encodeURIComponent(id)}/hold`, { method: 'DELETE' }),
  get: (id: string) => apiFetch<Appointment>(`/appointments/${encodeURIComponent(id)}`),
  cancel: (id: string, input: CancelAppointmentInput) =>
    apiFetch<CancelAppointmentResponse>(`/appointments/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: input,
    }),
  review: (id: string, input: CreateReviewInput) =>
    apiFetch<MyReview>(`/appointments/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      body: input,
    }),
  mine: (query: Partial<MyAppointmentsQuery>) =>
    apiFetchEnvelope<{ data: Appointment[]; meta: PaginationMeta }>(
      `/appointments/me${toSearchParams(query)}`,
    ),
};

export const appointmentKeys = {
  detail: (id: string) => ['appointments', id] as const,
  cancel: (id: string, input: CancelAppointmentInput) =>
    apiFetch<CancelAppointmentResponse>(`/appointments/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: input,
    }),
  review: (id: string, input: CreateReviewInput) =>
    apiFetch<MyReview>(`/appointments/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      body: input,
    }),
  mine: (query: Partial<MyAppointmentsQuery>) => ['appointments', 'me', query] as const,
  all: ['appointments'] as const,
};
