import { describe, expect, it, vi } from 'vitest';
import { GitHubClient, buildSearchQuery, quoteQualifier, type Fetcher } from './github';
import { GitHubApiError, OfflineError, RateLimitError, SecondaryRateLimitError } from './errors';
import { MemoryResponseCache } from './api-cache';
import { defaultSearchFilters, repositoryDtoFixture } from '@/test/fixtures';

function response(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

const searchBody = () => ({ total_count: 100, incomplete_results: false, items: [repositoryDtoFixture()] });
const limitHeaders = (remaining: number, reset = Math.floor(Date.now() / 1000) + 120) => ({
  'x-ratelimit-limit': '10', 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(reset), 'x-ratelimit-used': String(10 - remaining), 'x-ratelimit-resource': 'search',
});

function createClient(fetcher: Fetcher, options: Partial<ConstructorParameters<typeof GitHubClient>[0]> = {}) {
  const now = options.now ?? Date.now;
  return new GitHubClient({
    fetcher,
    // The cache shares the client's clock so injected time also ages cached entries.
    cache: new MemoryResponseCache(undefined, now),
    sleep: async () => {},
    isOnline: () => true,
    onRateLimit: undefined,
    onRevalidate: undefined,
    ...options,
  });
}

describe('search query building', () => {
  it('combines every filter into one GitHub query and quotes values with spaces', () => {
    const query = buildSearchQuery({ ...defaultSearchFilters, query: '  local first ', language: 'Jupyter Notebook', minStars: 100, maxStars: 5000, topics: ['cli', 'dev tools', ''], updatedAfter: '2025-01-01', createdAfter: '2024-06-01' });
    expect(query).toBe('local first language:"Jupyter Notebook" stars:100..5000 pushed:>=2025-01-01 created:>=2024-06-01 topic:cli topic:"dev tools"');
  });
  it('never sends an empty query and strips quote characters from qualifiers', () => {
    expect(buildSearchQuery({ ...defaultSearchFilters, query: '   ', minStars: 0 })).toBe('stars:>=1');
    expect(quoteQualifier('a"b')).toBe('ab');
    expect(buildSearchQuery({ ...defaultSearchFilters, query: '', minStars: 50 })).toBe('stars:>=50');
  });
});

describe('GitHubClient transport', () => {
  it('keeps the response and does not retry when cache storage fails', async () => {
    const cache = new MemoryResponseCache();
    vi.spyOn(cache, 'set').mockRejectedValue(new Error('disk full'));
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response(searchBody()));
    const result = await createClient(fetcher, { cache }).search({ ...defaultSearchFilters, minStars: 91, maxStars: 123 });
    expect(result.items).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending search without a transport retry', async () => {
    const fetcher = vi.fn<Fetcher>((_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('cancel', 'AbortError')));
    }));
    const controller = new AbortController();
    const request = createClient(fetcher).search(defaultSearchFilters, 1, controller.signal);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('respects exhausted search quotas across keywords until reset, without blocking core', async () => {
    let now = Date.now();
    const fetcher = vi.fn<Fetcher>()
      .mockResolvedValueOnce(response(searchBody(), 200, limitHeaders(0, Math.floor(now / 1000) + 60)))
      .mockResolvedValueOnce(response(repositoryDtoFixture()))
      .mockResolvedValueOnce(response(searchBody()));
    const client = createClient(fetcher, { now: () => now });
    await client.search(defaultSearchFilters);
    await expect(client.search(defaultSearchFilters, 2)).rejects.toBeInstanceOf(RateLimitError);
    await client.repository('octocat/project-1');
    expect(fetcher).toHaveBeenCalledTimes(2);
    now += 60_000;
    await client.search(defaultSearchFilters, 2);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('pauses all resources on headerless secondary limits and refuses anonymous /user', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response({ message: 'secondary rate limit' }, 403));
    const client = createClient(fetcher);
    await expect(client.currentUser()).rejects.toMatchObject({ status: 401 });
    await expect(client.search(defaultSearchFilters)).rejects.toMatchObject({ retryAfter: 60 });
    await expect(client.languages('octocat/project-1')).rejects.toBeInstanceOf(SecondaryRateLimitError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not persist authenticated user info', async () => {
    const cache = new MemoryResponseCache();
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response({
      ...repositoryDtoFixture().owner, name: null, bio: null, public_repos: 1, followers: 2,
    }));
    await createClient(fetcher, { cache, tokenProvider: () => 'fixture' }).currentUser();
    expect(fetcher.mock.calls[0][0]).toBe('https://api.github.com/user');
    expect(await cache.sizeBytes()).toBe(0);
  });
  it('sends the official API headers and maps pagination', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response(searchBody(), 200, { etag: '"v1"', ...limitHeaders(9) }));
    const client = createClient(fetcher);
    const page = await client.search({ ...defaultSearchFilters, sort: 'stars', order: 'asc' }, 2);
    const [url, init] = fetcher.mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://api.github.com/search/repositories');
    expect(parsed.searchParams.get('page')).toBe('2');
    expect(parsed.searchParams.get('per_page')).toBe('30');
    expect(parsed.searchParams.get('sort')).toBe('stars');
    expect(parsed.searchParams.get('order')).toBe('asc');
    expect((init?.headers as Headers).get('accept')).toBe('application/vnd.github+json');
    expect((init?.headers as Headers).get('x-github-api-version')).toBe('2022-11-28');
    expect(page.items[0].fullName).toBe('octocat/project-1');
    expect(page.source).toBe('github');
    expect(page.hasMore).toBe(true);
    expect(client.rateLimit?.remaining).toBe(9);
  });

  it('does not pass sort keys GitHub silently ignores', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response(searchBody()));
    await createClient(fetcher).search({ ...defaultSearchFilters, sort: 'created' });
    expect(new URL(fetcher.mock.calls[0][0]).searchParams.has('sort')).toBe(false);
  });

  it('caps pagination at the 1,000-result search ceiling', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response({ ...searchBody(), total_count: 50_000, items: new Array(30).fill(repositoryDtoFixture()) }));
    const page = await createClient(fetcher).search(defaultSearchFilters, 34);
    expect(page.page).toBe(34);
    expect(page.hasMore).toBe(false);
  });

  it('serves fresh responses from the cache without a network call', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response(searchBody(), 200, { etag: '"v1"' }));
    const client = createClient(fetcher);
    await client.search(defaultSearchFilters);
    const second = await client.search(defaultSearchFilters);
    expect(second.source).toBe('cache');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('shows a stale cache immediately, revalidates with ETag in the background and stops on 304', async () => {
    let now = 1_000_000;
    const revalidated: string[] = [];
    const fetcher = vi.fn<Fetcher>()
      .mockResolvedValueOnce(response(searchBody(), 200, { etag: '"v1"' }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const client = createClient(fetcher, { now: () => now, onRevalidate: (path) => revalidated.push(path) });
    await client.search(defaultSearchFilters);
    now += 10 * 60_000;
    const stale = await client.search(defaultSearchFilters);
    expect(stale.source).toBe('cache');
    expect(stale.revalidating).toBe(true);
    await client.waitForIdle();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect((fetcher.mock.calls[1][1]?.headers as Headers).get('if-none-match')).toBe('"v1"');
    expect(revalidated).toHaveLength(1);
    // The entry is fresh again, so a follow-up read causes no further request.
    const fresh = await client.search(defaultSearchFilters);
    expect(fresh.revalidating).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('only revalidates first pages so a long feed never fans out into a request burst', async () => {
    const fetcher = vi.fn<Fetcher>().mockImplementation(async () => response(searchBody()));
    const client = createClient(fetcher);
    await client.search(defaultSearchFilters, 2);
    await client.waitForIdle();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('serves the stale cache when the background revalidation is rate-limited, and says so', async () => {
    let now = 1_700_000_000_000;
    const fetcher = vi.fn<Fetcher>()
      .mockResolvedValueOnce(response(searchBody(), 200, { etag: '"v1"' }))
      .mockResolvedValueOnce(response({ message: 'API rate limit exceeded' }, 403, limitHeaders(0)));
    const client = createClient(fetcher, { now: () => now });
    await client.search(defaultSearchFilters);
    now += 10 * 60_000;
    const stale = await client.search(defaultSearchFilters);
    expect(stale.source).toBe('cache');
    expect(stale.revalidating).toBe(true);
    await client.waitForIdle();
    expect(fetcher).toHaveBeenCalledTimes(2);
    // During the cooldown the stale copy is returned again with the reason, without retrying.
    const again = await client.search(defaultSearchFilters);
    expect(again.source).toBe('cache');
    expect(again.staleReason).toBe('rate-limit');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('surfaces primary rate limits with the real reset time and never retries them', async () => {
    const reset = Math.floor(Date.now() / 1000) + 120;
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response({ message: 'API rate limit exceeded' }, 403, limitHeaders(0, reset)));
    const client = createClient(fetcher);
    const error = await client.search(defaultSearchFilters).catch((caught) => caught);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).resetAt.getTime()).toBe(reset * 1000);
    expect((error as RateLimitError).message).toMatch(/search rate limit/);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(client.rateLimit?.remaining).toBe(0);
  });

  it('honors a short Retry-After once, then reports a secondary rate limit', async () => {
    const brief = vi.fn<Fetcher>()
      .mockResolvedValueOnce(response({ message: 'secondary rate limit' }, 403, { 'retry-after': '2', ...limitHeaders(5) }))
      .mockResolvedValueOnce(response(searchBody(), 200, limitHeaders(4)));
    const client = createClient(brief);
    const page = await client.search(defaultSearchFilters);
    expect(page.source).toBe('github');
    expect(brief).toHaveBeenCalledTimes(2);

    const long = vi.fn<Fetcher>().mockResolvedValue(response({ message: 'secondary rate limit' }, 429, { 'retry-after': '90' }));
    await expect(createClient(long).search(defaultSearchFilters)).rejects.toBeInstanceOf(SecondaryRateLimitError);
    expect(long).toHaveBeenCalledTimes(1);
  });

  it('retries server errors with backoff but not client errors', async () => {
    const flaky = vi.fn<Fetcher>()
      .mockResolvedValueOnce(response({ message: 'boom' }, 502))
      .mockResolvedValueOnce(response(searchBody()));
    const page = await createClient(flaky).search(defaultSearchFilters);
    expect(page.source).toBe('github');
    expect(flaky).toHaveBeenCalledTimes(2);

    const rejected = vi.fn<Fetcher>().mockResolvedValue(response({ message: 'Validation Failed' }, 422));
    await expect(createClient(rejected).search(defaultSearchFilters)).rejects.toMatchObject({ status: 422, message: 'Validation Failed' });
    expect(rejected).toHaveBeenCalledTimes(1);
  });

  it('rejects responses that do not look like GitHub data instead of rendering them', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response({ total_count: 1, items: [{ id: 'not-a-number' }] }));
    await expect(createClient(fetcher).search(defaultSearchFilters)).rejects.toMatchObject({ message: 'GitHub returned data in an unexpected format.' });
  });

  it('explains an unreachable GitHub instead of passing on the browser\'s "Failed to fetch"', async () => {
    // The operating system still reports a connection (a firewall, VPN or outage), so this is not "offline".
    const blocked = vi.fn<Fetcher>().mockRejectedValue(new TypeError('Failed to fetch'));
    const failure = await createClient(blocked).search(defaultSearchFilters).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GitHubApiError);
    expect(failure).toMatchObject({ status: 0 });
    expect((failure as Error).message).toMatch(/GitHub could not be reached/);
    expect((failure as Error).message).not.toMatch(/Failed to fetch/);
  });

  it('serves cached data offline without touching the network', async () => {
    const fetcher = vi.fn<Fetcher>().mockResolvedValue(response(searchBody()));
    let online = true;
    const client = createClient(fetcher, { isOnline: () => online });
    await client.search(defaultSearchFilters);
    online = false;
    const cached = await client.search(defaultSearchFilters);
    expect(cached.source).toBe('cache');
    expect(fetcher).toHaveBeenCalledTimes(1);
    await client.repository('octocat/project-999').catch((error) => error);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(client.search({ ...defaultSearchFilters, query: 'uncached' })).rejects.toBeInstanceOf(OfflineError);
  });

  it('loads README, languages and contributors through the same client and treats a missing README as null', async () => {
    const readme = btoa('# Project');
    const fetcher = vi.fn<Fetcher>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/readme')) return url.includes('/missing/') ? response({ message: 'Not Found' }, 404) : response({ content: readme, encoding: 'base64' });
      if (url.endsWith('/languages')) return response({ TypeScript: 1000, Rust: 500 });
      if (url.includes('/contributors')) return response([{ login: 'octocat', avatar_url: 'https://avatars.githubusercontent.com/u/1', contributions: 42, html_url: 'https://github.com/octocat' }]);
      return response({ message: 'Not Found' }, 404);
    });
    const client = createClient(fetcher);
    expect(await client.readme('octocat/project')).toBe('# Project');
    expect(await client.languages('octocat/project')).toEqual({ TypeScript: 1000, Rust: 500 });
    expect((await client.contributors('octocat/project'))[0].contributions).toBe(42);
    expect(await client.readme('octocat/missing')).toBeNull();
  });

  it('refuses malformed repository names before any request is made', async () => {
    const fetcher = vi.fn<Fetcher>();
    const client = createClient(fetcher);
    await expect(client.repository('../../etc')).rejects.toMatchObject({ status: 400 });
    await expect(client.user('a/b')).rejects.toMatchObject({ status: 400 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('limits concurrent requests and never exceeds the queue limit', async () => {
    let inFlight = 0;
    let peak = 0;
    const fetcher = vi.fn<Fetcher>().mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return response(searchBody());
    });
    const client = createClient(fetcher);
    await Promise.all(new Array(12).fill(0).map((_, index) => client.search({ ...defaultSearchFilters, query: `q${index}` })));
    expect(peak).toBeLessThanOrEqual(4);
    expect(fetcher).toHaveBeenCalledTimes(12);
  });
});
