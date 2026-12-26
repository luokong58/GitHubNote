import { describe, expect, it } from 'vitest';
import { decodeReadme, repositoryDtoSchema, searchResponseSchema, toRepository } from './github-dto';
import { repositoryDtoFixture } from '@/test/fixtures';

describe('GitHub DTO boundary', () => {
  it('validates the official response and converts it into the internal repository model', () => {
    const dto = repositoryDtoSchema.parse(repositoryDtoFixture());
    const repository = toRepository(dto);
    expect(repository.fullName).toBe('octocat/project-1');
    expect(repository.stars).toBe(12346);
    expect(repository.owner).toBe('octocat');
    expect(repository.license).toBe('MIT');
    // Real watchers come from subscribers_count; watchers_count merely repeats the star count.
    expect(repository.watchers).toBe(789);
  });

  it('falls back safely when optional fields are missing', () => {
    const dto = repositoryDtoSchema.parse({ ...repositoryDtoFixture(), topics: undefined, license: null, description: null, pushed_at: null, subscribers_count: undefined });
    const repository = toRepository(dto);
    expect(repository.topics).toEqual([]);
    expect(repository.license).toBeNull();
    expect(repository.description).toBe('');
    expect(repository.pushedAt).toBe(repository.updatedAt);
    expect(repository.watchers).toBe(repository.stars);
  });

  it('rejects malformed API data instead of presenting it as genuine', () => {
    expect(() => repositoryDtoSchema.parse({ id: 'not-a-number' })).toThrow();
    expect(() => repositoryDtoSchema.parse({ ...repositoryDtoFixture(), html_url: 'javascript:alert(1)' })).toThrow();
    expect(() => searchResponseSchema.parse({ total_count: 1, items: [{}] })).toThrow();
  });

  it('maps a non-SPDX license to its display name and decodes UTF-8 base64 README content', () => {
    const repository = toRepository(repositoryDtoSchema.parse({ ...repositoryDtoFixture(), license: { spdx_id: 'NOASSERTION', name: 'Custom License' } }));
    expect(repository.license).toBe('Custom License');
    const text = 'GitHubNote — 开源项目';
    const bytes = new TextEncoder().encode(text);
    const binary = String.fromCharCode(...bytes);
    expect(decodeReadme(btoa(binary))).toBe(text);
  });
});
