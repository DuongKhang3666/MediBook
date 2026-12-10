import { parseDurationSeconds } from './duration';

describe('parseDurationSeconds', () => {
  it.each([
    ['900', 900],
    ['30s', 30],
    ['15m', 900],
    ['2h', 7200],
    ['1d', 86400],
  ])('%s -> %i', (input, expected) => {
    expect(parseDurationSeconds(input)).toBe(expected);
  });

  it('throws on garbage', () => {
    expect(() => parseDurationSeconds('15 minutes')).toThrow();
  });
});
