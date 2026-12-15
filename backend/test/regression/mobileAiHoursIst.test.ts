// Mobile app: AI Reports, Forecast and Morning Brief showed the stored UTC hour buckets as local
// hours (a 3:30–4:30 PM IST rush read "10 AM"), and the AI Reports chart showed UTC hours 10–22.
// The app now shows them in IST (UTC+5:30, each bucket starts at :30). The helper is plain
// TypeScript in the app; the app has no test runner, so it is tested here.
import fs from 'fs';
import path from 'path';
import { utcHourIstMinutes, utcHourToIst, utcHourRangeIst, istHourlyBuckets } from '../../../mobile/src/utils/istHours';

describe('mobile: UTC hour buckets shown in IST', () => {
  it('clock time and range', () => {
    expect(utcHourIstMinutes(10)).toBe(930);
    expect(utcHourToIst(10)).toBe('3:30 PM');
    expect(utcHourToIst(0)).toBe('5:30 AM');
    expect(utcHourToIst(19)).toBe('12:30 AM');
    expect(utcHourRangeIst(10)).toBe('3:30 PM – 4:30 PM');
    expect(utcHourRangeIst(23)).toBe('4:30 AM – 5:30 AM');
  });

  it('AI Reports chart: IST 10:30 AM – 11:30 PM, in IST order, labelled by IST hour', () => {
    const values = Array.from({ length: 24 }, (_, h) => h * 10);   // value = 10 × UTC hour
    const b = istHourlyBuckets(values, 10, 23);
    expect(b.map(x => x.utcHour)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(b[0]).toEqual({ utcHour: 5, value: 50, label: '10' });   // 10:30 AM IST
    expect(b.find(x => x.utcHour === 10)?.label).toBe('3');          // 3:30 PM IST
    expect(b[b.length - 1]).toEqual({ utcHour: 18, value: 180, label: '11' });   // 11:30 PM IST
  });

  it('the three AI screens use the IST helper, not a bare-hour formatter', () => {
    const dir = path.join(__dirname, '../../../mobile/src/screens/ai');
    for (const f of ['AIReportsScreen.tsx', 'ForecastScreen.tsx', 'MorningBriefScreen.tsx']) {
      const s = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(s).toContain("from '../../utils/istHours'");
      expect(s).not.toMatch(/if \(h < 12\) return `\$\{h\} AM`/);
    }
    const reports = fs.readFileSync(path.join(dir, 'AIReportsScreen.tsx'), 'utf8');
    expect(reports).not.toContain('hourlyRevenue.slice(10, 23)');
  });
});
