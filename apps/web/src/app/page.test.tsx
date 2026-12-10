import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import HomePage from './page';

describe('HomePage', () => {
  it('renders the call to action', () => {
    render(<HomePage />);
    expect(screen.getByRole('link', { name: 'Tìm bác sĩ' })).toHaveAttribute('href', '/doctors');
  });
});
