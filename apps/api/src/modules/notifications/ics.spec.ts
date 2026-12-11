import { buildIcs, foldLine, icsText } from './ics';

describe('ics', () => {
  it('escapes TEXT values', () => {
    expect(icsText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
  });

  it('folds long lines at 75 octets without splitting UTF-8 characters', () => {
    const line = `SUMMARY:${'Khám bệnh với ThS. BS Nguyễn Văn Ánh '.repeat(4)}`;
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((p, i) => {
      expect(Buffer.byteLength(p, 'utf8')).toBeLessThanOrEqual(75);
      if (i > 0) expect(p.startsWith(' ')).toBe(true);
    });
    expect(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join('')).toBe(line);
  });

  it('builds a UTC event with CRLF line endings', () => {
    const ics = buildIcs(
      {
        uid: 'appt1@medibook',
        start: new Date('2026-12-20T01:00:00Z'),
        end: new Date('2026-12-20T01:30:00Z'),
        summary: 'Khám bệnh',
        description: 'Mã: MB-1',
        location: '123 Nguyễn Huệ, Quận 1',
      },
      new Date('2026-12-11T00:00:00Z'),
    );
    expect(ics).toContain('DTSTART:20261220T010000Z\r\n');
    expect(ics).toContain('DTEND:20261220T013000Z\r\n');
    expect(ics).toContain('LOCATION:123 Nguyễn Huệ\\, Quận 1\r\n');
    expect(ics).toContain('METHOD:PUBLISH');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
  });
});
