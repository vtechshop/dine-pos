// Default "today" / "N days ago" dates for report filters, forms and file names used the UTC date
// (new Date().toISOString().slice(0, 10)), which is still the previous day from 00:00 to 05:30 IST.
import { describe, expect, it } from 'vitest';
import { istDateString } from '../istDate';

// Every source file's text, via Vite (no Node APIs, so the web type check needs no Node types)
const SOURCES = import.meta.glob<string>(['../../**/*.{ts,tsx}', '!../../**/__tests__/**'], {
  query: '?raw', import: 'default', eager: true,
});

describe('istDateString', () => {
  it('is the IST date just after midnight IST, when the UTC date is still the day before', () => {
    const at = new Date('2026-12-01T19:30:00.000Z');          // 01:00 IST on 2 Dec
    expect(at.toISOString().slice(0, 10)).toBe('2026-12-01');  // what the old code used
    expect(istDateString(at)).toBe('2026-12-02');
    expect(istDateString(new Date(at.getTime() - 7 * 86_400_000))).toBe('2026-11-25');   // "7 days ago"
  });

  it('no page takes "today" or "N days ago" from the UTC date', () => {
    const files = Object.entries(SOURCES);
    expect(files.length).toBeGreaterThan(50);   // the glob really found the source tree
    const offenders: string[] = [];
    for (const [file, text] of files) {
      text.split(/\r?\n/).forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;   // comments may quote the old code
        if (/new Date\(\)\.toISOString\(\)\.(slice\(0,\s*10\)|split\('T'\)\[0\])/.test(line)
          || /setDate\(\w+\.getDate\(\)\s*-\s*\w+\);\s*return \w+\.toISOString\(\)/.test(line)) {
          offenders.push(`${file.replace(/^(\.\.\/)+/, '')}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
