// AI peak / busy hours are stored as UTC hour buckets; the website now shows them in IST
// (UTC+5:30, so a bucket starts at :30) whatever the device's own time zone is.
import { describe, it, expect } from 'vitest';
import { utcHourIstMinutes, utcHourToIst, utcHourRangeIst } from '../istDate';

describe('UTC hour buckets shown in IST', () => {
  it('start minute after IST midnight', () => {
    expect(utcHourIstMinutes(0)).toBe(330);     // 5:30 AM
    expect(utcHourIstMinutes(10)).toBe(930);    // 3:30 PM
    expect(utcHourIstMinutes(19)).toBe(30);     // 12:30 AM (next IST day)
  });
  it('clock time and range', () => {
    expect(utcHourToIst(10)).toBe('3:30 PM');
    expect(utcHourToIst(6)).toBe('11:30 AM');
    expect(utcHourToIst(18)).toBe('11:30 PM');
    expect(utcHourToIst(19)).toBe('12:30 AM');
    expect(utcHourRangeIst(10)).toBe('3:30 PM – 4:30 PM');
    expect(utcHourRangeIst(23)).toBe('4:30 AM – 5:30 AM');
  });
});
