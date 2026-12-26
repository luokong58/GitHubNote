import { describe, expect, it, vi } from 'vitest';
import { channelLabels, filtersForChannel, mergeRepositories, recommendRepositories, scoreRepository, sourcesForPage } from './recommendation';
import { buildSearchQuery } from '@/services/github';
import { repositoryFixture } from '@/test/fixtures';

describe('explainable local recommendations', () => {
  it('deduplicates repositories and limits repeated owners', () => {
    const repositories = [1, 2, 3, 4].map((id) => repositoryFixture(id, { owner: 'same-owner' }));
    repositories.push(repositoryFixture(1));
    repositories.push(repositoryFixture(5, { owner: 'different-owner', stars: 100 }));
    const result = recommendRepositories(repositories, []);
    expect(result).toHaveLength(5);
    // One owner cannot take the first three slots even when all of its projects score higher.
    expect(result.slice(0, 3).map((entry) => entry.repository.owner)).toEqual(['same-owner', 'same-owner', 'different-owner']);
    expect(new Set(result.map((entry) => entry.repository.id).values()).size).toBe(5);
  });

  it('weights interests and explains the result', () => {
    const repository = repositoryFixture(1, { topics: ['machine-learning'], description: 'AI agent framework' });
    const result = scoreRepository(repository, ['agent'], new Set());
    expect(result.score).toBeGreaterThan(20);
    expect(result.reasons.some((reason) => reason.includes('agent'))).toBe(true);
  });

  it('downweights already viewed repositories', () => {
    // Freeze the clock: the freshness term depends on "now", and the two scores must be compared exactly.
    vi.useFakeTimers();
    try {
      const repository = repositoryFixture();
      const normal = scoreRepository(repository, [], new Set());
      const viewed = scoreRepository(repository, [], new Set([repository.fullName.toLowerCase()]));
      expect(viewed.score).toBe(normal.score - 22);
      expect(viewed.reasons).toContain('Lowered because you already viewed it');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sinks a viewed project in the ranking, not merely in its score', () => {
    const top = repositoryFixture(1, { stars: 50_000 });
    const runnerUp = repositoryFixture(2, { stars: 12_000 });
    const ranked = recommendRepositories([top, runnerUp], [], new Set([top.fullName.toLowerCase()]));
    expect(ranked[0].repository.id).toBe(2);
    expect(ranked[1].repository.id).toBe(1);
  });

  it('prefers fresh, popular, documented projects over stale ones', () => {
    const fresh = repositoryFixture(1, { stars: 50_000 });
    const stale = repositoryFixture(2, { stars: 5, pushedAt: '2020-01-01T00:00:00Z', description: '', topics: [] });
    expect(scoreRepository(fresh, [], new Set()).score).toBeGreaterThan(scoreRepository(stale, [], new Set()).score);
    expect(scoreRepository(stale, [], new Set()).score).toBeGreaterThanOrEqual(0);
  });

  it('uses favorite language and topics as a behavior signal', () => {
    const repository = repositoryFixture(1, { language: 'Rust', topics: ['sqlite'] });
    const sameTopic = repositoryFixture(2, { language: 'Rust', topics: ['sqlite'] });
    const sameLanguage = repositoryFixture(3, { language: 'Rust', topics: ['cli'] });
    const unrelated = repositoryFixture(4, { language: 'Go', topics: ['http'] });
    expect(scoreRepository(repository, [], new Set(), [sameTopic]).reasons).toContain('Related to favorites tagged #sqlite');
    expect(scoreRepository(repository, [], new Set(), [sameLanguage]).reasons).toContain('Written in Rust, like your favorites');
    expect(scoreRepository(repository, [], new Set(), [unrelated]).reasons).toEqual(scoreRepository(repository, [], new Set()).reasons);
  });

  it('keeps the explanation short: at most three reasons, each within 48 characters', () => {
    const interest = `rust ${'x'.repeat(60)}`;
    const repository = repositoryFixture(1, { description: interest, topics: ['rust'] });
    const { reasons } = scoreRepository(repository, [interest], new Set([repository.fullName.toLowerCase()]));
    expect(reasons).toHaveLength(3);
    expect(reasons[0].startsWith('Matches your interest: rust')).toBe(true);
    expect(reasons[0]).toHaveLength(48);
    expect(reasons[0].endsWith('…')).toBe(true);
  });
});

describe('channel sources', () => {
  it('maps every channel onto an official search query', () => {
    for (const { id } of channelLabels) {
      const query = buildSearchQuery(filtersForChannel(id));
      // Longer than the bare `stars:>=1` fallback the client applies to an empty query.
      expect(query.length).toBeGreaterThan(10);
      expect(query).not.toMatch(/undefined|null/);
    }
    expect(buildSearchQuery(filtersForChannel('python'))).toBe('language:Python stars:>=500');
    expect(buildSearchQuery(filtersForChannel('agent'))).toBe('agent stars:>=20 topic:ai-agents');
    expect(buildSearchQuery(filtersForChannel('cpp'))).toBe('language:C++ stars:>=300');
  });

  it('lets interests narrow only the mixed All channel', () => {
    expect(filtersForChannel('python', ['rust']).query).toBe('');
    expect(filtersForChannel('all', ['rust']).query).toBe('rust');
    expect(filtersForChannel('all').query).toBe('');
    expect(filtersForChannel('all').minStars).toBe(1_000);
  });

  it('narrows the fresh stream with an interest from the very first screen', () => {
    const [fresh, popular] = sourcesForPage('all', ['python'], 1);
    expect(fresh).toMatchObject({ query: 'python', minStars: 50, sort: 'updated' });
    // The popular stream stays general so widely adopted projects are still discovered.
    expect(popular).toMatchObject({ query: '', minStars: 500, sort: 'stars' });
    // Several interests rotate through later pages, one stream per page.
    expect(sourcesForPage('all', ['rust', 'cli'], 2)[0]).toMatchObject({ sort: 'stars', query: 'rust', minStars: 50 });
    expect(sourcesForPage('all', ['rust', 'cli'], 3)[0]).toMatchObject({ sort: 'updated', query: 'cli', minStars: 50 });
    expect(sourcesForPage('all', ['rust', 'cli'], 4)[0]).toMatchObject({ sort: 'stars', query: 'rust' });
    // Without interests nothing is narrowed.
    expect(sourcesForPage('all', [], 1)).toEqual([filtersForChannel('updated'), filtersForChannel('trending')]);
    expect(sourcesForPage('all', [], 5)[0]).toMatchObject({ sort: 'updated', minStars: 1_000, query: '' });
    // Every narrowed source still has something to search for.
    expect(buildSearchQuery(sourcesForPage('all', ['python'], 1)[0])).toBe('python stars:>=50');
  });

  it('spends the anonymous search budget carefully on the All channel', () => {
    expect(sourcesForPage('python', ['rust'], 3)).toEqual([filtersForChannel('python')]);
    expect(sourcesForPage('all', [], 1).map((source) => source.sort)).toEqual(['updated', 'stars']);
    // Ten pages cost eleven searches: two for the first screen, one for each page after.
    const requests = Array.from({ length: 10 }, (_, index) => sourcesForPage('all', ['rust'], index + 1).length).reduce((total, count) => total + count, 0);
    expect(requests).toBe(11);
    // Narrowing never produces a query GitHub would reject.
    for (let page = 1; page <= 12; page += 1) {
      for (const source of sourcesForPage('all', ['rust', 'cli', 'ai agent'], page)) {
        expect(buildSearchQuery(source).length).toBeGreaterThan(12);
      }
    }
  });
});

describe('merging pages', () => {
  it('appends only unseen repositories and never mutates the existing feed', () => {
    const existing = [repositoryFixture(1), repositoryFixture(2)];
    const merged = mergeRepositories(existing, [repositoryFixture(2), repositoryFixture(3), repositoryFixture(3), repositoryFixture(1)]);
    expect(merged.map((repository) => repository.id)).toEqual([1, 2, 3]);
    expect(existing).toHaveLength(2);
    expect(mergeRepositories([], [])).toEqual([]);
  });
});
