import { describe, expect, it } from 'vitest';
import { MemoryResponseCache, parseRateLimit } from './api-cache';

describe('response cache', () => {
  // Each entry costs (key + JSON-serialized payload) × 2 bytes. A string payload of 300
  // characters serializes to 302 with its quotes, so `/page-N` costs 618 bytes and a
  // 2,000-byte budget holds exactly three entries.
  const payload = 'x'.repeat(300);

  it('evicts the least recently used entries once the byte budget is exceeded', async () => {
    let now = 0;
    const cache = new MemoryResponseCache(2_000, () => now);
    for (let index = 0; index < 5; index += 1) {
      now += 1;
      await cache.set(`/page-${index}`, payload, `"e${index}"`);
    }
    expect(await cache.sizeBytes()).toBe(3 * 618);
    expect(await cache.get('/page-0')).toBeNull();
    expect(await cache.get('/page-1')).toBeNull();
    for (const key of ['/page-2', '/page-3', '/page-4']) expect(await cache.get(key)).not.toBeNull();
  });

  it('a touch refreshes recency so a validated entry outlives a newer-but-stale one', async () => {
    let now = 0;
    const cache = new MemoryResponseCache(2_000, () => now);
    for (let index = 0; index < 3; index += 1) {
      now += 1;
      await cache.set(`/page-${index}`, payload);
    }
    await cache.touch('/page-0');
    now += 1;
    await cache.set('/page-9', payload);
    // page-0 was validated most recently, so page-1 is now the oldest.
    expect(await cache.get('/page-0')).not.toBeNull();
    expect(await cache.get('/page-1')).toBeNull();
    expect(await cache.get('/page-2')).not.toBeNull();
  });

  it('replacing a key charges the new payload only, and a touch never rewrites the payload', async () => {
    const cache = new MemoryResponseCache(2_000);
    await cache.set('/page-0', payload, '"v1"');
    await cache.set('/page-0', 'short', '"v2"');
    expect(await cache.sizeBytes()).toBe((7 + 7) * 2);
    await cache.touch('/page-0');
    expect(await cache.get('/page-0')).toMatchObject({ data: 'short', etag: '"v2"' });
  });

  it('skips a single entry larger than the whole budget and reports clears', async () => {
    const cache = new MemoryResponseCache(1_000);
    await cache.set('/huge', 'y'.repeat(5_000));
    expect(await cache.get('/huge')).toBeNull();
    await cache.set('/small', 'y'.repeat(10));
    expect(await cache.clear()).toBe(1);
    expect(await cache.sizeBytes()).toBe(0);
  });

  it('reads GitHub rate-limit headers and ignores incomplete ones', () => {
    const complete = new Headers({ 'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798212251', 'x-ratelimit-used': '10', 'x-ratelimit-resource': 'search' });
    expect(parseRateLimit(complete)).toEqual({ limit: 10, remaining: 0, reset: 1798212251, used: 10, resource: 'search' });
    expect(parseRateLimit(new Headers({ 'x-ratelimit-limit': '10' }))).toBeNull();
    expect(parseRateLimit(new Headers({ 'x-ratelimit-limit': 'many', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' }))).toBeNull();
  });
});
