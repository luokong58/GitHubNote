import type { Repository } from '@/types';

export function repositoryFixture(id = 1, overrides: Partial<Repository> = {}): Repository {
  return {
    id, name: `project-${id}`, fullName: `octocat/project-${id}`, owner: 'octocat',
    ownerAvatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4', description: 'A local-first toolkit for developers.',
    htmlUrl: `https://github.com/octocat/project-${id}`, homepage: null, language: 'TypeScript',
    topics: ['react', 'developer-tools'], stars: 12_345 + id, forks: 456, watchers: 789,
    openIssues: 12, license: 'MIT', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z',
    pushedAt: new Date().toISOString(), defaultBranch: 'main', size: 2048, ...overrides,
  };
}

export function repositoryDtoFixture(id = 1) {
  const repository = repositoryFixture(id);
  return {
    id: repository.id, name: repository.name, full_name: repository.fullName,
    owner: { login: repository.owner, avatar_url: repository.ownerAvatarUrl, html_url: 'https://github.com/octocat' },
    description: repository.description, html_url: repository.htmlUrl, homepage: null, language: repository.language,
    topics: repository.topics, stargazers_count: repository.stars, forks_count: repository.forks,
    subscribers_count: repository.watchers, watchers_count: repository.stars,
    open_issues_count: repository.openIssues,
    license: { spdx_id: 'MIT', name: 'MIT License' }, created_at: repository.createdAt,
    updated_at: repository.updatedAt, pushed_at: repository.pushedAt, default_branch: 'main', size: repository.size,
  };
}

export const defaultSearchFilters = { query: 'react', language: '', minStars: 0, topics: [], sort: 'best-match' as const, order: 'desc' as const };

export const readmeMarkdown = [
  '<p align="center"><img src="docs/logo.png" width="120" alt="logo"></p>',
  '',
  '# Project',
  '',
  'A <b>bold</b> claim and a [doc link](CONTRIBUTING.md).',
  '',
  '```ts',
  'const items: Array<string> = [];',
  'if (a < b && b > c) { run(); }',
  '```',
  '',
  '- [x] done',
  '- [ ] todo',
  '',
  '<script>window.__pwned = true</script>',
  // An HTML block swallows every line up to the next blank line, so keep one here.
  '<img src="x" onerror="window.__pwned = true">',
  '',
  '[bad](javascript:alert(1))',
].join('\n');
