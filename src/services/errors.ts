import { fullTime } from '@/lib/utils';

export class GitHubApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'GitHubApiError';
  }
}

/** Primary rate limit: the hourly/minute quota for a resource is exhausted. */
export class RateLimitError extends GitHubApiError {
  readonly remaining: number;
  readonly resetAt: Date;

  constructor(resetAt: Date, remaining = 0, resource = 'core') {
    super(`GitHub's ${resource === 'search' ? 'search' : 'API'} rate limit was reached. It resets at ${fullTime(resetAt)}.`, 403, Math.max(0, Math.ceil((resetAt.getTime() - Date.now()) / 1000)));
    this.name = 'RateLimitError';
    this.resetAt = resetAt;
    this.remaining = remaining;
  }
}

/** Secondary rate limit: GitHub asks to slow down for a short period (Retry-After / 429). */
export class SecondaryRateLimitError extends GitHubApiError {
  constructor(retryAfterSeconds: number) {
    super(`GitHub asked GitHubNote to slow down. Try again in ${Math.max(1, retryAfterSeconds)} seconds.`, 403, retryAfterSeconds);
    this.name = 'SecondaryRateLimitError';
  }
}

export class OfflineError extends Error {
  constructor() {
    super('You appear to be offline. Reconnect to load new projects — your library and cached pages remain available.');
    this.name = 'OfflineError';
  }
}

/** What a reader should be told when a request never left the device or never arrived. */
export const UNREACHABLE_MESSAGE = 'GitHub could not be reached. Check your connection and try again.';

export function userFacingError(error: unknown): string {
  // The browser reports a blocked or failed request as a TypeError with wording of its own.
  if (error instanceof TypeError && /failed to fetch|networkerror|network request failed|load failed/i.test(error.message)) return UNREACHABLE_MESSAGE;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please try again.';
}

/**
 * Retry policy for GitHub queries: one retry, except when waiting a second
 * cannot change the outcome (quota exhausted or no connection).
 */
export function retryGitHubQuery(failureCount: number, error: unknown): boolean {
  if (error instanceof GitHubApiError && error.status < 500) return false;
  return failureCount < 1 && !(error instanceof OfflineError);
}
