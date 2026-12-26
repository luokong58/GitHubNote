import { describe, expect, it } from 'vitest';
import { fullDate, fullNumber, fullTime } from './utils';

describe('number and date formatting', () => {
  it('follows the language of the interface on every system', () => {
    // Built from local time components, so the expectation holds in any time zone.
    expect(fullDate(new Date(2026, 11, 26, 13, 5))).toBe('Dec 26, 2026, 1:05 PM');
    expect(fullDate(new Date(2026, 0, 3, 18, 7))).toBe('Jan 3, 2026, 6:07 PM');
    expect(fullTime(new Date(2026, 11, 26, 9, 7))).toBe('9:07 AM');
    expect(fullTime(new Date(2026, 11, 26, 18, 7))).toBe('6:07 PM');
    // Seconds since the epoch, as GitHub reports quota resets.
    expect(fullTime(new Date(2026, 11, 26, 9, 7).getTime())).toBe('9:07 AM');
    expect(fullNumber(50_000)).toBe('50,000');
    expect(fullNumber(0)).toBe('0');
  });

  it('says so instead of printing an invalid date', () => {
    expect(fullDate('not a date')).toBe('Unknown date');
    expect(fullTime(Number.NaN)).toBe('Unknown time');
  });
});
