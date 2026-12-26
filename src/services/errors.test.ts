import { describe, expect, it } from 'vitest';
import { OfflineError, RateLimitError, UNREACHABLE_MESSAGE, retryGitHubQuery, userFacingError } from './errors';

describe('messages shown to the reader', () => {
  it('never repeats the browser\'s own wording for a request that did not get through', () => {
    expect(userFacingError(new TypeError('Failed to fetch'))).toBe(UNREACHABLE_MESSAGE);
    expect(userFacingError(new TypeError('Load failed'))).toBe(UNREACHABLE_MESSAGE);
    expect(userFacingError(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(UNREACHABLE_MESSAGE);
  });

  it('keeps the explanations that were written for the reader, and a fallback for everything else', () => {
    expect(userFacingError(new RateLimitError(new Date('2026-12-26T13:05:00'), 0, 'search'))).toMatch(/search rate limit was reached\. It resets at 1:05 PM\./);
    expect(userFacingError(new OfflineError())).toMatch(/Reconnect to load new projects/);
    expect(userFacingError(new Error('database is locked'))).toBe('database is locked');
    expect(userFacingError('raw string')).toBe('Something went wrong. Please try again.');
    expect(userFacingError(undefined)).toBe('Something went wrong. Please try again.');
  });

  it('retries once, unless waiting cannot change the outcome', () => {
    expect(retryGitHubQuery(0, new Error('boom'))).toBe(true);
    expect(retryGitHubQuery(1, new Error('boom'))).toBe(false);
    expect(retryGitHubQuery(0, new RateLimitError(new Date(), 0))).toBe(false);
    expect(retryGitHubQuery(0, new OfflineError())).toBe(false);
  });
});
