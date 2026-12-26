import { invoke, isTauri } from '@tauri-apps/api/core';
import type { RateLimitInfo } from '@/types';

export interface CachedResponse<T> {
  data: T;
  etag?: string;
  cachedAt: number;
}

/**
 * Disposable storage for validated GitHub responses. Desktop builds persist to the
 * `http_cache` SQLite table through Rust; the browser development shell and unit
 * tests use an in-memory implementation with the same contract.
 */
export interface ResponseCache {
  get<T>(key: string): Promise<CachedResponse<T> | null>;
  set<T>(key: string, data: T, etag?: string): Promise<void>;
  /** Refresh the recency timestamp after a 304 without rewriting the payload. */
  touch(key: string): Promise<void>;
  clear(): Promise<number>;
  sizeBytes(): Promise<number>;
}

/** Upper bound for the in-memory cache so long browser sessions stay bounded. */
export const MEMORY_CACHE_BUDGET_BYTES = 4 * 1024 * 1024;

export class MemoryResponseCache implements ResponseCache {
  private readonly entries = new Map<string, { serialized: string; etag?: string; cachedAt: number }>();
  private bytes = 0;

  constructor(private readonly budgetBytes = MEMORY_CACHE_BUDGET_BYTES, private readonly now: () => number = Date.now) {}

  async get<T>(key: string): Promise<CachedResponse<T> | null> {
    const entry = this.entries.get(key);
    if (!entry) return null;
    return { data: JSON.parse(entry.serialized) as T, etag: entry.etag, cachedAt: entry.cachedAt };
  }

  async set<T>(key: string, data: T, etag?: string): Promise<void> {
    const serialized = JSON.stringify(data);
    if (serialized.length * 2 > this.budgetBytes) return; // A single oversized response is not cacheable.
    this.delete(key);
    this.entries.set(key, { serialized, etag, cachedAt: this.now() });
    this.bytes += this.cost(key, serialized);
    this.prune();
  }

  async touch(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (entry) entry.cachedAt = this.now();
  }

  async clear(): Promise<number> {
    const count = this.entries.size;
    this.entries.clear();
    this.bytes = 0;
    return count;
  }

  async sizeBytes(): Promise<number> {
    return this.bytes;
  }

  private cost(key: string, serialized: string) {
    return (key.length + serialized.length) * 2;
  }

  private delete(key: string) {
    const entry = this.entries.get(key);
    if (entry) {
      this.bytes -= this.cost(key, entry.serialized);
      this.entries.delete(key);
    }
  }

  private prune() {
    while (this.bytes > this.budgetBytes && this.entries.size > 0) {
      const oldest = [...this.entries.entries()].sort((a, b) => a[1].cachedAt - b[1].cachedAt)[0];
      if (!oldest) break;
      this.delete(oldest[0]);
    }
  }
}

interface StoredHttpRecord {
  responseJson: string;
  etag: string | null;
  updatedAt: string;
}

/** Persists responses in SQLite through the Rust layer, with LRU pruning by `cache_limit_mb`. */
class TauriResponseCache implements ResponseCache {
  async get<T>(key: string): Promise<CachedResponse<T> | null> {
    const record = await invoke<StoredHttpRecord | null>('cache_get', { key });
    if (!record) return null;
    const cachedAt = Date.parse(record.updatedAt);
    if (Number.isNaN(cachedAt)) return null;
    return { data: JSON.parse(record.responseJson) as T, etag: record.etag ?? undefined, cachedAt };
  }

  set<T>(key: string, data: T, etag?: string): Promise<void> {
    return invoke('cache_put', { key, responseJson: JSON.stringify(data), etag: etag ?? null });
  }

  touch(key: string): Promise<void> {
    return invoke('cache_touch', { key });
  }

  async clear(): Promise<number> {
    return invoke<number>('cache_clear');
  }

  async sizeBytes(): Promise<number> {
    const stats = await invoke<{ entries: number; bytes: number }>('cache_stats');
    return stats.bytes;
  }
}

export const responseCache: ResponseCache = isTauri() ? new TauriResponseCache() : new MemoryResponseCache();

export function parseRateLimit(headers: Headers): RateLimitInfo | null {
  const limit = headers.get('x-ratelimit-limit');
  const remaining = headers.get('x-ratelimit-remaining');
  const reset = headers.get('x-ratelimit-reset');
  if (!limit || !remaining || !reset) return null;
  const parsed = { limit: Number(limit), remaining: Number(remaining), reset: Number(reset) };
  if ([parsed.limit, parsed.remaining, parsed.reset].some((value) => Number.isNaN(value))) return null;
  return { ...parsed, used: Number(headers.get('x-ratelimit-used') ?? 0), resource: headers.get('x-ratelimit-resource') ?? 'core' };
}
