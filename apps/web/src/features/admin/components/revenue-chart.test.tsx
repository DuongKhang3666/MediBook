import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RevenueChart } from './revenue-chart';

describe('RevenueChart', () => {
  it('exposes every period to assistive technology in a table', () => {
    render(
      <RevenueChart
        points={[
          { period: '2026-12-01', revenue: 300_000, appointments: 1 },
          { period: '2026-12-02', revenue: 0, appointments: 0 },
        ]}
      />,
    );
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('2026-12-01');
    expect(rows[1]).toHaveTextContent('300.000');
  });
});
