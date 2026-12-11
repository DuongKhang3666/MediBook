import type {
  AvailabilityResponse,
  DoctorDetail,
  DoctorListQuery,
  DoctorReview,
  DoctorSlotsResponse,
  DoctorSummary,
  PaginationMeta,
  Specialty,
} from '@medibook/shared';
import { apiFetch, apiFetchEnvelope } from '@/lib/api-client';

export interface Paged<T> {
  data: T[];
  meta: PaginationMeta;
}

function fetchPage<T>(path: string): Promise<Paged<T>> {
  return apiFetchEnvelope<Paged<T>>(path);
}

export function toSearchParams(query: Partial<DoctorListQuery>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '' && value !== null) params.set(key, String(value));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

export const catalogApi = {
  specialties: () => apiFetch<Specialty[]>('/specialties'),
  doctors: (query: Partial<DoctorListQuery>) =>
    fetchPage<DoctorSummary>(`/doctors${toSearchParams(query)}`),
  doctor: (id: string) => apiFetch<DoctorDetail>(`/doctors/${encodeURIComponent(id)}`),
  reviews: (id: string, page = 1) =>
    fetchPage<DoctorReview>(`/doctors/${encodeURIComponent(id)}/reviews?page=${page}`),
  slots: (id: string, date: string) =>
    apiFetch<DoctorSlotsResponse>(`/doctors/${encodeURIComponent(id)}/slots?date=${date}`),
  availability: (id: string, month: string) =>
    apiFetch<AvailabilityResponse>(
      `/doctors/${encodeURIComponent(id)}/availability?month=${month}`,
    ),
};

export const catalogKeys = {
  specialties: ['specialties'] as const,
  doctors: (query: Partial<DoctorListQuery>) => ['doctors', query] as const,
  reviews: (id: string, page: number) => ['doctors', id, 'reviews', page] as const,
  slots: (id: string, date: string) => ['slots', id, date] as const,
  availability: (id: string, month: string) => ['availability', id, month] as const,
};
