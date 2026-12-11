import type { PatientProfile } from '@medibook/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as api from '../api';
import { accountApi } from '../api';
import { HealthProfileSection } from './health-profile-form';

vi.mock('../api', async (orig) => ({
  ...(await orig<typeof api>()),
  accountApi: { patientProfile: vi.fn(), updatePatientProfile: vi.fn() },
}));

const profile: PatientProfile = {
  dateOfBirth: '1990-05-20',
  gender: 'FEMALE',
  address: null,
  insuranceNumber: null,
  bloodType: 'O+',
  allergies: 'Penicillin',
  emergencyContact: null,
};

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <HealthProfileSection />
    </QueryClientProvider>,
  );
}

describe('HealthProfileSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fills the form and saves cleared fields as null', async () => {
    vi.mocked(accountApi.patientProfile).mockResolvedValue(profile);
    vi.mocked(accountApi.updatePatientProfile).mockResolvedValue({ ...profile, allergies: null });
    const u = userEventLib.setup();
    renderSection();
    const allergies = await screen.findByLabelText('Dị ứng');
    expect(allergies).toHaveValue('Penicillin');
    expect(screen.getByLabelText('Nhóm máu')).toHaveValue('O+');
    await u.clear(allergies);
    await u.click(screen.getByRole('button', { name: 'Lưu thông tin sức khoẻ' }));
    expect(await screen.findByText('Đã lưu thông tin sức khoẻ.')).toBeInTheDocument();
    expect(vi.mocked(accountApi.updatePatientProfile).mock.calls[0]?.[0]).toEqual({
      ...profile,
      allergies: null,
    });
  });

  it('rejects a malformed BHYT number', async () => {
    vi.mocked(accountApi.patientProfile).mockResolvedValue(profile);
    const u = userEventLib.setup();
    renderSection();
    await u.type(await screen.findByLabelText('Số thẻ BHYT'), '12345');
    await u.click(screen.getByRole('button', { name: 'Lưu thông tin sức khoẻ' }));
    expect(await screen.findByText(/Số thẻ BHYT gồm 15 ký tự/)).toBeInTheDocument();
    expect(accountApi.updatePatientProfile).not.toHaveBeenCalled();
  });
});
