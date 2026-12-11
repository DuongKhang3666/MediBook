import type { DoctorDetail } from '@medibook/shared';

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
