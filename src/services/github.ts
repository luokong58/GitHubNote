import { z } from 'zod';
import { parseRateLimit, responseCache, type ResponseCache } from './api-cache';
import {
  contributorDtoSchema, decodeReadme, rateLimitResponseSchema, readmeResponseSchema,
  repositoryDtoSchema, searchResponseSchema, toContributor, toRepository, userDtoSchema,
} from './github-dto';
import { GitHubApiError, OfflineError, RateLimitError, SecondaryRateLimitError } from './errors';
import type { Contributor, RateLimitInfo, Repository, SearchFilters, SearchPage, StaleReason } from '@/types';
import { useNetworkStore } from '@/stores/network-store';
import { queryClient } from '@/lib/query-client';

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface RequestOptions {
  signal?: AbortSignal;
  cacheTtlMs?: number;
  retries?: number;
  /** Serve stale cache immediately and refresh it in the background (default true). */
  revalidate?: boolean;
  /** Bypass the cache for both reads and writes. */
  noCache?: boolean;
}

interface ClientOptions {
  fetcher?: Fetcher;
  cache?: ResponseCache;
  baseUrl?: string;
  /** Supplies an optional token for authenticated requests; never persisted by the client. */
  tokenProvider?: () => string | undefined;
  onRateLimit?: (info: RateLimitInfo) => void;
  /** Fired after a background revalidation settles so callers can refetch from the fresh cache. */
  onRevalidate?: (path: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Overrides connectivity detection in tests. */
  isOnline?: () => boolean;
  perPage?: number;
}

export interface RequestResult<T> {
  data: T;
  fromCache: boolean;
  /** Why an expired cache entry was served instead of a fresh response. */
  staleReason?: StaleReason;
  /** True when cached data was served immediately while a refresh runs in the background. */
  revalidating: boolean;
}

export const DEFAULT_PER_PAGE = 30;
const MAX_CONCURRENT_REQUESTS = 4;
const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_CACHE_TTL_MS = 5 * 60_000;
/** Minimum spacing between background revalidation attempts for the same resource. */
const REVALIDATION_COOLDOWN_MS = 30_000;
/** Secondary rate limits with a short Retry-After are honored with a single wait. */
const MAX_HONORED_RETRY_AFTER_SECONDS = 8;
const DEFAULT_RETRY_AFTER_SECONDS = 60;
/** GitHub caps repository search at 1,000 results; paging beyond that repeats the last page. */
const SEARCH_RESULT_CEILING = 1000;

const defaultNow = () => Date.now();
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const defaultIsOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** Quotes a qualifier value that contains spaces so it stays a single search token. */
export function quoteQualifier(value: string): string {
  const trimmed = value.trim().replace(/"/g, '');
  if (!trimmed) return '';
  return /\s/.test(trimmed) ? `"${trimmed}"` : trimmed;
}

/** Builds the `q` parameter of `/search/repositories` from structured filters. */
export function buildSearchQuery(filters: SearchFilters): string {
  const qualifiers: string[] = [];
  const text = filters.query.trim();
  if (text) qualifiers.push(text);
  const language = quoteQualifier(filters.language);
  if (language) qualifiers.push(`language:${language}`);
  if (filters.maxStars !== undefined && filters.maxStars >= 0) {
    qualifiers.push(`stars:${filters.minStars}..${filters.maxStars}`);
  } else if (filters.minStars > 0) {
    qualifiers.push(`stars:>=${filters.minStars}`);
  }
  if (filters.updatedAfter) qualifiers.push(`pushed:>=${filters.updatedAfter}`);
  if (filters.createdAfter) qualifiers.push(`created:>=${filters.createdAfter}`);
  filters.topics.map(quoteQualifier).filter(Boolean).forEach((topic) => qualifiers.push(`topic:${topic}`));
  // An empty query is rejected by GitHub.
  return qualifiers.length ? qualifiers.join(' ') : 'stars:>=1';
}

const fullNamePattern = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;

function repoPath(fullName: string, suffix = ''): string {
  const match = fullNamePattern.exec(fullName.trim());
  if (!match || /^\.{1,2}$/.test(match[2])) throw new GitHubApiError(`"${fullName}" is not a valid repository name.`, 400);
  return `/repos/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2])}${suffix}`;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function cancelled(): DOMException {
  return new DOMException('The request was cancelled.', 'AbortError');
}

export class GitHubClient {
  readonly cache: ResponseCache;
  private readonly fetcher: Fetcher;
  private readonly baseUrl: string;
  private readonly tokenProvider?: () => string | undefined;
  private readonly onRateLimit?: (info: RateLimitInfo) => void;
  private readonly onRevalidate?: (path: string) => void;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly isOnline: () => boolean;
  private readonly perPage: number;
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly cooldownUntil = new Map<string, number>();
  private readonly cooldownReasons = new Map<string, StaleReason>();
  private lastRateLimit: RateLimitInfo | null = null;
  private readonly exhausted = new Map<string, number>();
  private slowUntil = 0;

  constructor(options: ClientOptions = {}) {
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
    this.cache = options.cache ?? responseCache;
    this.baseUrl = (options.baseUrl ?? 'https://api.github.com').replace(/\/$/, '');
    this.tokenProvider = options.tokenProvider;
    this.onRateLimit = options.onRateLimit;
    this.onRevalidate = options.onRevalidate;
    this.now = options.now ?? defaultNow;
    this.sleep = options.sleep ?? defaultSleep;
    this.isOnline = options.isOnline ?? defaultIsOnline;
    this.perPage = options.perPage ?? DEFAULT_PER_PAGE;
  }

  /** Most recent rate-limit snapshot received from GitHub, if any. */
  get rateLimit(): RateLimitInfo | null {
    return this.lastRateLimit;
  }

  /** Resolves once every in-flight request has settled. Intended for tests. */
  async waitForIdle(): Promise<void> {
    while (this.active > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 5));
    }
  }

  // ------------------------------------------------------------------ transport

  private async acquire(): Promise<void> {
    if (this.active < MAX_CONCURRENT_REQUESTS) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active -= 1;
  }

  private async request<T>(path: string, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<RequestResult<T>> {
    if (options.noCache) {
      if (!this.isOnline()) throw new OfflineError();
      return this.perform(path, schema, options);
    }

    if (options.signal?.aborted) throw cancelled();
    const cached = await this.cache.get<T>(path).catch(() => null);
    if (options.signal?.aborted) throw cancelled();
    if (cached && this.now() - cached.cachedAt < (options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS)) {
      return { data: cached.data, fromCache: true, revalidating: false };
    }
    if (cached) {
      if (!this.isOnline()) return { data: cached.data, fromCache: true, staleReason: 'offline', revalidating: false };
      const cooling = (this.cooldownUntil.get(path) ?? 0) > this.now();
      const reason = this.cooldownReasons.get(path);
      if (cooling && reason) return { data: cached.data, fromCache: true, staleReason: reason, revalidating: false };
      // Cache-first: show what we have now and revalidate against GitHub in the background.
      // Only first pages opt in, so a long scrolled feed never fans out into a burst of requests.
      if (options.revalidate !== false && !cooling && !options.signal?.aborted) {
        this.revalidateInBackground(path, schema, options, cached);
      }
      return { data: cached.data, fromCache: true, revalidating: options.revalidate !== false };
    }

    if (!this.isOnline()) throw new OfflineError();
    return this.perform(path, schema, options);
  }

  private revalidateInBackground<T>(path: string, schema: z.ZodType<T>, options: RequestOptions, cached: { data: T; etag?: string }): void {
    this.cooldownUntil.set(path, this.now() + REVALIDATION_COOLDOWN_MS);
    this.cooldownReasons.delete(path);
    void this.perform(path, schema, { ...options, signal: undefined, retries: 0 }, cached)
      .then(({ staleReason }) => {
        if (staleReason) this.cooldownReasons.set(path, staleReason);
      }).catch((error: unknown) => {
        this.cooldownReasons.set(path, this.staleReasonFor(error));
      })
      .finally(() => this.onRevalidate?.(path));
  }

  private staleReasonFor(error: unknown): StaleReason {
    if (error instanceof RateLimitError || error instanceof SecondaryRateLimitError) return 'rate-limit';
    if (error instanceof OfflineError || !this.isOnline()) return 'offline';
    return 'error';
  }

  private async perform<T>(path: string, schema: z.ZodType<T>, options: RequestOptions, cached?: { data: T; etag?: string }): Promise<RequestResult<T>> {
    await this.acquire();
    try {
      const retries = options.retries ?? 2;
      const resource = path.startsWith('/search/') ? 'search' : 'core';
      let lastError: unknown;
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        if (options.signal?.aborted) throw cancelled();
        if (this.slowUntil > this.now()) throw new SecondaryRateLimitError(Math.ceil((this.slowUntil - this.now()) / 1000));
        const until = this.exhausted.get(resource) ?? 0;
        if (path !== '/rate_limit' && until > this.now()) throw new RateLimitError(new Date(until), 0, resource);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort('timeout'), REQUEST_TIMEOUT_MS);
        const abort = () => controller.abort(options.signal?.reason);
        options.signal?.addEventListener('abort', abort, { once: true });
        try {
          const response = await this.send(path, controller.signal, options.noCache ? undefined : cached?.etag);
          const info = parseRateLimit(response.headers);
          if (info) this.recordRateLimit(info);
          const retryAfter = this.retryAfterSeconds(response.headers);
          if (response.headers.get('x-ratelimit-remaining') === '0') {
            const reset = Math.max(this.resetTime(response.headers).getTime(), this.now() + (retryAfter ?? 0) * 1000);
            this.exhausted.set(resource, Math.max(until, reset));
          }

          if (response.status === 304 && cached) {
            await this.cache.touch(path).catch(() => undefined);
            return { data: cached.data, fromCache: true, revalidating: false };
          }
          if (response.status === 403 || response.status === 429) {
            if (response.headers.get('x-ratelimit-remaining') === '0') {
              throw new RateLimitError(new Date(this.exhausted.get(resource)!), 0, resource);
            }
            const body = await response.json().catch(() => null) as { message?: string } | null;
            if (response.status === 429 || retryAfter !== null || /secondary rate limit|abuse detection/i.test(body?.message ?? '')) {
              // Secondary rate limit: GitHub asked for a pause. Honor a short one once, then surface it.
              const pause = Math.max(1, retryAfter ?? DEFAULT_RETRY_AFTER_SECONDS);
              const deadline = this.now() + pause * 1000;
              this.slowUntil = Math.max(this.slowUntil, deadline);
              if (pause <= MAX_HONORED_RETRY_AFTER_SECONDS && attempt === 0 && retries > 0) {
                await this.sleep(pause * 1000);
                if (this.slowUntil === deadline) this.slowUntil = 0;
                continue;
              }
              throw new SecondaryRateLimitError(pause);
            }
            throw new GitHubApiError(body?.message ?? 'GitHub denied this request.', response.status);
          }
          if (!response.ok) {
            const body = await response.json().catch(() => null) as { message?: string } | null;
            throw new GitHubApiError(body?.message ?? `GitHub request failed (${response.status}).`, response.status, this.retryAfterSeconds(response.headers) ?? undefined);
          }

          const json: unknown = await response.json();
          const data = schema.parse(json);
          // A full disk or an oversized entry should not trigger more GitHub requests.
          if (!options.noCache) await this.cache.set(path, data, response.headers.get('etag') ?? undefined).catch(() => undefined);
          return { data, fromCache: false, revalidating: false };
        } catch (error) {
          if (options.signal?.aborted) throw cancelled();
          // Quota limits, client errors and schema violations are deterministic: retrying cannot help.
          if (error instanceof RateLimitError || error instanceof SecondaryRateLimitError) throw error;
          if (error instanceof GitHubApiError && error.status < 500) throw error;
          if (error instanceof z.ZodError) throw new GitHubApiError('GitHub returned data in an unexpected format.', 502);
          if (controller.signal.aborted || isAbortError(error)) {
            // The 15 second timeout fired: the caller's own cancellation is handled above.
            lastError = new GitHubApiError('GitHub did not respond in time. Please try again.', 0);
          } else {
            lastError = error;
          }
          if (attempt < retries) await this.sleep(Math.min(4_000, 400 * 2 ** attempt));
        } finally {
          clearTimeout(timeout);
          options.signal?.removeEventListener('abort', abort);
        }
      }
      // The network failed but an earlier copy exists: keep the user reading and say why.
      if (cached) {
        return { data: cached.data, fromCache: true, staleReason: this.isOnline() ? 'error' : 'offline', revalidating: false };
      }
      if (!this.isOnline()) throw new OfflineError();
      // Anything that is not one of our own errors is a transport failure. The browser's wording
      // ("Failed to fetch") tells a reader nothing, so it is replaced by an explanation.
      throw lastError instanceof GitHubApiError
        ? lastError
        : new GitHubApiError('GitHub could not be reached. Check your connection — or that a firewall, VPN or proxy allows api.github.com — then try again.', 0);
    } finally {
      this.release();
    }
  }

  private async send(path: string, signal: AbortSignal, etag?: string): Promise<Response> {
    const headers = new Headers({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    });
    const token = this.tokenProvider?.();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (etag) headers.set('If-None-Match', etag);
    return this.fetcher(`${this.baseUrl}${path}`, { headers, signal });
  }

  private recordRateLimit(info: RateLimitInfo): void {
    this.lastRateLimit = info;
    this.onRateLimit?.(info);
  }

  private resetTime(headers: Headers): Date {
    const reset = Number(headers.get('x-ratelimit-reset'));
    const valid = Number.isFinite(reset) && reset > 0;
    return new Date((valid ? reset : Math.floor(this.now() / 1000) + 60) * 1000);
  }

  private retryAfterSeconds(headers: Headers): number | null {
    const raw = headers.get('retry-after');
    if (raw === null) return null;
    const seconds = Number(raw);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
  }

  // ------------------------------------------------------------------ endpoints

  async search(filters: SearchFilters, page = 1, signal?: AbortSignal): Promise<SearchPage> {
    const params = new URLSearchParams({ q: buildSearchQuery(filters), page: String(page), per_page: String(this.perPage) });
    // GitHub's repository search silently ignores unsupported sort keys such as `created`.
    if (filters.sort !== 'best-match' && filters.sort !== 'created') {
      params.set('sort', filters.sort);
      params.set('order', filters.order);
    }
    const result = await this.request(`/search/repositories?${params}`, searchResponseSchema, { signal, revalidate: page === 1 });
    const reachable = Math.min(result.data.total_count, SEARCH_RESULT_CEILING);
    return {
      items: result.data.items.map(toRepository),
      totalCount: result.data.total_count,
      page,
      hasMore: page * this.perPage < reachable && result.data.items.length > 0,
      incompleteResults: result.data.incomplete_results,
      source: result.fromCache ? 'cache' : 'github',
      staleReason: result.staleReason,
      revalidating: result.revalidating,
    };
  }

  async repository(fullName: string, signal?: AbortSignal): Promise<Repository> {
    const { data } = await this.request(repoPath(fullName), repositoryDtoSchema, { signal, cacheTtlMs: 10 * 60_000 });
    if (data.subscribers_count === undefined) throw new GitHubApiError('GitHub did not provide the subscriber count.', 422);
    return toRepository(data);
  }

  async readme(fullName: string, signal?: AbortSignal): Promise<string | null> {
    try {
      const { data } = await this.request(repoPath(fullName, '/readme'), readmeResponseSchema, { signal, cacheTtlMs: 60 * 60_000, retries: 1 });
      if (data.encoding.toLowerCase() !== 'base64') throw new GitHubApiError('GitHub returned the README in an unsupported encoding.', 415);
      return decodeReadme(data.content);
    } catch (error) {
      if (error instanceof GitHubApiError && error.status === 404) return null;
      throw error;
    }
  }

  async languages(fullName: string, signal?: AbortSignal): Promise<Record<string, number>> {
    const { data } = await this.request(repoPath(fullName, '/languages'), z.record(z.string(), z.number()), { signal, cacheTtlMs: 60 * 60_000 });
    return data;
  }

  async contributors(fullName: string, signal?: AbortSignal): Promise<Contributor[]> {
    const { data } = await this.request(repoPath(fullName, '/contributors?per_page=12'), z.array(contributorDtoSchema), { signal, cacheTtlMs: 60 * 60_000 });
    return data.map(toContributor);
  }

  async user(username: string, signal?: AbortSignal): Promise<z.infer<typeof userDtoSchema>> {
    const login = username.trim();
    if (!/^[A-Za-z0-9-]+$/.test(login)) throw new GitHubApiError(`"${username}" is not a valid GitHub username.`, 400);
    const { data } = await this.request(`/users/${encodeURIComponent(login)}`, userDtoSchema, { signal, cacheTtlMs: 60 * 60_000 });
    return data;
  }

  /** Never send an anonymous /user request or persist an account response. */
  async currentUser(signal?: AbortSignal): Promise<z.infer<typeof userDtoSchema>> {
    if (!this.tokenProvider?.()) throw new GitHubApiError('GitHub sign-in is unavailable.', 401);
    return (await this.request('/user', userDtoSchema, { signal, noCache: true, retries: 0 })).data;
  }

  /** Current quotas per resource. This endpoint never counts against any rate limit. */
  async rateLimits(signal?: AbortSignal): Promise<RateLimitInfo[]> {
    const { data } = await this.request('/rate_limit', rateLimitResponseSchema, { signal, noCache: true, retries: 0 });
    return Object.entries(data.resources)
      .filter(([, value]) => value.limit > 0 && value.reset > 0)
      .map(([resource, value]) => ({ resource, ...value }));
  }

  async clearCache(clear = () => this.cache.clear()): Promise<number> {
    this.cooldownUntil.clear();
    this.cooldownReasons.clear();
    return clear();
  }
}

/** Query-key roots backed by GitHub responses; refreshed after a background revalidation. */
const GITHUB_QUERY_ROOTS = ['feed', 'repository', 'readme', 'overview'] as const;

export const githubClient = new GitHubClient({
  onRateLimit: (info) => useNetworkStore.getState().setRateLimit(info),
  onRevalidate: () => {
    // Refetch only what is on screen. Each refetch reads the freshly written cache, so this
    // costs no network requests unless an entry is still stale and eligible for revalidation.
    for (const root of GITHUB_QUERY_ROOTS) void queryClient.invalidateQueries({ queryKey: [root], refetchType: 'active' });
  },
});
