import { maskPatientName } from './doctor.mapper';

describe('maskPatientName', () => {
  it('keeps the family name and initials the rest', () => {
    expect(maskPatientName('Nguyễn Văn An')).toBe('Nguyễn V. A.');
    expect(maskPatientName('  Lê   Chi ')).toBe('Lê C.');
    expect(maskPatientName('Madonna')).toBe('M.');
  });
});
