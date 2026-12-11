import type { DoctorDetail, DoctorSummary, Specialty } from '@medibook/shared';

const API = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/** Public profile for the ISR doctor page (SYSTEM_DESIGN 15). null = 404. */
export async function fetchDoctorForPage(id: string): Promise<DoctorDetail | null> {
  const res = await fetch(`${API}/api/v1/doctors/${encodeURIComponent(id)}`, {
    next: { revalidate: 300, tags: [`doctor:${id}`] },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Doctor ${id}: API responded ${res.status}`);
  return ((await res.json()) as { data: DoctorDetail }).data;
}

/** Home page data. Failures degrade to an empty section instead of breaking the landing page. */
async function fetchPublic<T>(path: string, revalidate: number): Promise<T | null> {
  try {
    const res = await fetch(`${API}/api/v1${path}`, { next: { revalidate } });
    if (!res.ok) return null;
    return ((await res.json()) as { data: T }).data;
  } catch {
    return null;
  }
}

export async function fetchSpecialtiesForPage(): Promise<Specialty[]> {
  return (await fetchPublic<Specialty[]>('/specialties', 3600)) ?? [];
}

/** `/doctors` is ordered by rating (best first), so the first page is the featured list. */
export async function fetchFeaturedDoctors(limit: number): Promise<DoctorSummary[]> {
  return (await fetchPublic<DoctorSummary[]>(`/doctors?pageSize=${limit}`, 300)) ?? [];
}
