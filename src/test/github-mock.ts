import { vi } from 'vitest';
import { repositoryDtoFixture } from './fixtures';

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

export const rateLimitHeaders = {
  'x-ratelimit-limit': '10',
  'x-ratelimit-remaining': '9',
  'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600),
  'x-ratelimit-used': '1',
  'x-ratelimit-resource': 'search',
};

type Route = (url: URL, init?: RequestInit) => Response | Promise<Response>;

export interface GitHubMockOptions {
  /** Repositories returned by `/search/repositories`, applied to every page. */
  searchItems?: Array<ReturnType<typeof repositoryDtoFixture>>;
  totalCount?: number;
  readme?: string | null;
  /** Extra overrides keyed by pathname, e.g. `{ '/repos/octocat/project-1/readme': () => json({}, 404) }`. */
  routes?: Record<string, Route>;
}

/**
 * Replaces `fetch` for the duration of a test with an API-shaped GitHub mock, so
 * components and hooks exercise the real client without touching the network.
 */
export function installGitHubMock(options: GitHubMockOptions = {}) {
  const items = options.searchItems ?? [1, 2, 3, 4, 5, 6].map((id) => repositoryDtoFixture(id));
  const readme = options.readme === undefined ? '# Project\n\nMocked README body.' : options.readme;
  const calls: Array<{ url: string; headers: Headers }> = [];

  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.toString(), headers: new Headers(init?.headers) });
    const path = url.pathname;
    const override = options.routes?.[path];
    if (override) return override(url, init);
    if (path === '/search/repositories') {
      return json({ total_count: options.totalCount ?? items.length, incomplete_results: false, items }, 200, { etag: `"search-${url.searchParams.get('page') ?? 1}"`, ...rateLimitHeaders });
    }
    if (path === '/rate_limit') {
      return json({ resources: { core: { limit: 60, remaining: 59, reset: 1798215791, used: 1 }, search: { limit: 10, remaining: 9, reset: 1798212251, used: 1 } } });
    }
    const match = path.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
    if (match) {
      const id = Number(match[2].split('-').pop()) || 1;
      if (match[3] === '/readme') {
        if (readme === null) return json({ message: 'Not Found' }, 404);
        return json({ content: btoa(unescape(encodeURIComponent(readme))), encoding: 'base64' });
      }
      if (match[3] === '/languages') return json({ TypeScript: 7000, Rust: 3000 });
      if (match[3] === '/contributors') return json([{ login: 'octocat', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4', contributions: 42, html_url: 'https://github.com/octocat' }]);
      return json(repositoryDtoFixture(id), 200, { etag: `"repo-${id}"`, ...rateLimitHeaders });
    }
    return json({ message: 'Not Found' }, 404);
  });

  vi.stubGlobal('fetch', handler);
  return { fetcher: handler, calls };
}
