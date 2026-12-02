// Phone app hotfix: the Morning Brief screen crashed ("Cannot read property 'toFixed' of null") when the
// Business Metrics section was opened — the server stores estimatedProfit and estimatedProfitMarginPct
// as null (see services/morningBriefBuilder.ts), and the screen formatted them unconditionally.
// Same bug as the web dashboard card fixed on 24 Nov 2026.
import fs from 'fs';
import path from 'path';
import { fmt, pct, marginText } from '../../../mobile/src/screens/ai/morningBriefFormat';

const screen = fs.readFileSync(path.join(__dirname, '../../../mobile/src/screens/ai/MorningBriefScreen.tsx'), 'utf8');
const builder = fs.readFileSync(path.join(__dirname, '../../src/services/morningBriefBuilder.ts'), 'utf8');

describe('Mobile Morning Brief formatting survives missing figures', () => {
  it('the server really stores no profit estimate (why the screen must cope)', () => {
    expect(builder).toMatch(/estimatedProfit:\s+null,/);
    expect(builder).toMatch(/estimatedProfitMarginPct:\s+null,/);
  });

  it('missing profit and margin show "—" and "not estimated" instead of crashing', () => {
    expect(fmt(null, '₹')).toBe('—');
    expect(fmt(undefined, '₹')).toBe('—');
    expect(marginText(null)).toBe('not estimated');
    expect(marginText(undefined)).toBe('not estimated');
    expect(pct(null)).toBe('');
    expect(pct(undefined)).toBe('');                       // older briefs without the field
  });

  it('real figures are formatted as before', () => {
    expect(fmt(12500, '₹')).toBe(`₹${(12500).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
    expect(fmt(0, '₹')).toBe('₹0');
    expect(marginText(32.456)).toBe('32.5%');
    expect(pct(4.25)).toBe('+4.3%');
    expect(pct(-3)).toBe('-3.0%');
  });

  it('the screen uses the safe helpers for every nullable figure', () => {
    expect(screen).toMatch(/import \{ fmt, pct, marginText \} from '\.\/morningBriefFormat';/);
    expect(screen).toMatch(/\['Profit', fmt\(b\.estimatedProfit, cur\)\]/);
    expect(screen).toMatch(/\['Margin', marginText\(b\.estimatedProfitMarginPct\)\]/);
    expect(screen).not.toMatch(/estimatedProfitMarginPct\.toFixed/);
    expect(screen).toMatch(/b\.revenueVs7DayAvgPct != null &&/);
    expect(screen).toMatch(/b\.ordersVs7DayAvgPct != null &&/);
  });
});
