import { screen } from '@testing-library/react';
import userEventLib from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test-utils';
import { WeeklyScheduleEditor } from './weekly-schedule-editor';

const api = vi.hoisted(() => ({ weekly: vi.fn(), saveWeekly: vi.fn() }));
vi.mock('../api/doctor-schedule-api', async (orig) => ({
  ...(await orig<object>()),
  doctorScheduleApi: api,
}));

describe('WeeklyScheduleEditor', () => {
  beforeEach(() => {
    api.weekly
      .mockReset()
      .mockResolvedValue([{ dayOfWeek: 1, startTime: '08:00', endTime: '11:30' }]);
    api.saveWeekly.mockReset().mockImplementation(async (shifts: unknown) => shifts);
  });

  it('adds an afternoon shift and saves the whole week', async () => {
    const user = userEventLib.setup();
    renderWithQuery(<WeeklyScheduleEditor />);
    await screen.findByDisplayValue('08:00');
    const addButtons = screen.getAllByRole('button', { name: '+ Thêm ca' });
    await user.click(addButtons[0]!); // Monday is listed first
    await user.click(screen.getByRole('button', { name: 'Lưu lịch' }));
    expect(api.saveWeekly).toHaveBeenCalledWith([
      { dayOfWeek: 1, startTime: '08:00', endTime: '11:30' },
      { dayOfWeek: 1, startTime: '13:30', endTime: '17:00' },
    ]);
    expect(await screen.findByText('Đã lưu.')).toBeInTheDocument();
  });

  it('blocks overlapping shifts before calling the API', async () => {
    api.weekly.mockResolvedValue([
      { dayOfWeek: 2, startTime: '08:00', endTime: '12:00' },
      { dayOfWeek: 2, startTime: '11:00', endTime: '13:00' },
    ]);
    const user = userEventLib.setup();
    renderWithQuery(<WeeklyScheduleEditor />);
    await user.click(await screen.findByRole('button', { name: 'Lưu lịch' }));
    expect(await screen.findByText(/không được chồng lên nhau/)).toBeInTheDocument();
    expect(api.saveWeekly).not.toHaveBeenCalled();
  });
});
