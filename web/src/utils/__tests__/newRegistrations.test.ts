import { describe, it, expect } from 'vitest';
import { pickNewRegistrations, NEW_REGISTRATION_DAYS } from '../newRegistrations';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

describe('pickNewRegistrations', () => {
  it('keeps only hotels registered in the last 7 days', () => {
    const rows = [
      { _id: 'a', createdAt: daysAgo(0.5) },
      { _id: 'b', createdAt: daysAgo(6.9) },
      { _id: 'c', createdAt: daysAgo(7.1) },
      { _id: 'd', createdAt: daysAgo(30) },
    ];
    expect(pickNewRegistrations(rows, NOW).map(r => r._id)).toEqual(['a', 'b']);
    expect(NEW_REGISTRATION_DAYS).toBe(7);
  });

  it('puts the newest registration first even if the input is unordered', () => {
    const rows = [
      { _id: 'old', createdAt: daysAgo(5) },
      { _id: 'new', createdAt: daysAgo(0.1) },
      { _id: 'mid', createdAt: daysAgo(2) },
    ];
    expect(pickNewRegistrations(rows, NOW).map(r => r._id)).toEqual(['new', 'mid', 'old']);
  });

  it('skips rows with a missing or bad date instead of crashing', () => {
    const rows = [
      { _id: 'ok', createdAt: daysAgo(1) },
      { _id: 'bad', createdAt: 'not a date' },
      { _id: 'empty', createdAt: '' },
    ];
    expect(pickNewRegistrations(rows, NOW).map(r => r._id)).toEqual(['ok']);
  });

  it('returns nothing when there are no recent registrations', () => {
    expect(pickNewRegistrations([{ createdAt: daysAgo(20) }], NOW)).toEqual([]);
    expect(pickNewRegistrations([], NOW)).toEqual([]);
  });
});
