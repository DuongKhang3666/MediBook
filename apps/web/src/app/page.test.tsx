import type { DoctorSummary, Specialty } from '@medibook/shared';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomePage from './page';

const catalog = vi.hoisted(() => ({
  fetchSpecialtiesForPage: vi.fn<() => Promise<Specialty[]>>(),
  fetchFeaturedDoctors: vi.fn<(limit: number) => Promise<DoctorSummary[]>>(),
}));
vi.mock('@/features/catalog/server', () => catalog);
// The session-dependent part of the header has its own test.
vi.mock('@/features/auth/components/header-auth-actions', () => ({
  HeaderAuthActions: () => null,
}));

const doctor: DoctorSummary = {
  id: 'd1',
  fullName: 'Nguyễn Văn An',
  title: 'ThS. BS',
  avatarUrl: null,
  specialty: { id: 's1', name: 'Tim mạch', slug: 'tim-mach' },
  yearsOfExperience: 12,
  consultationFee: 300_000,
  ratingAvg: 4.8,
  ratingCount: 25,
  isAcceptingBookings: true,
};

describe('HomePage', () => {
  beforeEach(() => {
    catalog.fetchSpecialtiesForPage.mockResolvedValue([
      { id: 's1', name: 'Tim mạch', slug: 'tim-mach', description: null, iconUrl: null },
    ]);
    catalog.fetchFeaturedDoctors.mockResolvedValue([doctor]);
  });

  it('searches doctors by name through a GET form on /doctors', async () => {
    render(await HomePage());
    const input = screen.getByRole('searchbox', { name: 'Tìm bác sĩ theo tên' });
    expect(input).toHaveAttribute('name', 'q');
    expect(input.closest('form')).toHaveAttribute('action', '/doctors');
  });

  it('links specialties to the filtered list and shows featured doctors', async () => {
    render(await HomePage());
    expect(screen.getByRole('link', { name: 'Tim mạch' })).toHaveAttribute(
      'href',
      '/doctors?specialty=tim-mach',
    );
    expect(catalog.fetchFeaturedDoctors).toHaveBeenCalledWith(6);
    expect(screen.getByRole('link', { name: /Nguyễn Văn An/ })).toHaveAttribute(
      'href',
      '/doctors/d1',
    );
  });

  it('hides empty sections when the API is unreachable', async () => {
    catalog.fetchSpecialtiesForPage.mockResolvedValue([]);
    catalog.fetchFeaturedDoctors.mockResolvedValue([]);
    render(await HomePage());
    expect(screen.queryByRole('heading', { name: 'Chuyên khoa' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Bác sĩ nổi bật' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tìm bác sĩ' })).toBeInTheDocument();
  });
});
