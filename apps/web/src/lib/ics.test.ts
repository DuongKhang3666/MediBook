import { describe, expect, it } from 'vitest';
import { buildIcs, foldLine, icsText } from './ics';

describe('ics', () => {
  it('escapes text values', () => {
    expect(icsText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
  });

  it('folds long lines by UTF-8 bytes', () => {
    const folded = foldLine(`SUMMARY:${'Khám bệnh '.repeat(12)}`);
    for (const part of folded.split('\r\n')) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, '')).toBe(`SUMMARY:${'Khám bệnh '.repeat(12)}`);
  });

  it('builds a UTC event with the email UID', () => {
    const ics = buildIcs(
      {
        uid: 'a1@medibook',
        start: new Date('2026-12-20T02:00:00.000Z'),
        end: new Date('2026-12-20T02:30:00.000Z'),
        summary: 'Khám bệnh với BS An',
        description: 'Mã lịch hẹn MB123',
      },
      new Date('2026-12-11T00:00:00.000Z'),
    );
    expect(ics).toContain('UID:a1@medibook\r\n');
    expect(ics).toContain('DTSTART:20261220T020000Z\r\n');
    expect(ics).toContain('DTEND:20261220T023000Z\r\n');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});
