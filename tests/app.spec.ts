import { test, expect, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * End-to-end tests against the real interface in a real browser engine.
 * Every network request is answered locally: nothing here talks to GitHub,
 * so the suite runs offline, deterministically and without spending quota.
 */

const API = 'https://api.github.com';
const STORAGE_KEY = 'githubnote:web-dev-state';
/** A valid 1×1 transparent PNG, used for covers, avatars and README images. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const README = [
  '# Tested README',
  '',
  'This README came from the **mocked official API** and is rendered as real markup.',
  '',
  '<p align="center"><img src="docs/logo.png" width="80" alt="logo"></p>',
  '',
  '[Contributing](CONTRIBUTING.md) · [Site](https://example.com/docs) · [Unsafe](javascript:alert(1))',
  '',
  '## Guide',
  '',
  '[Jump to the guide](#guide)',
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
  '<img src="x" onerror="window.__pwned = true">',
].join('\n');

/**
 * Fixed once per run: a repository's dates must depend only on its position, never on the moment
 * its page happens to be requested, or later pages would look "newer" than earlier ones.
 */
const STARTED_AT = Date.now();
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** A repository exactly as the official REST API returns it. */
function dto(id: number, owner: string, index: number) {
  return {
    id, name: `project-${id}`, full_name: `${owner}/project-${id}`,
    owner: { login: owner, avatar_url: `https://avatars.githubusercontent.com/u/${id}?v=4`, html_url: `https://github.com/${owner}` },
    description: index % 4 === 0
      ? 'A local-first toolkit with synchronization, conflict resolution, encrypted storage and a plugin system. This description is deliberately long so that the card is taller than its neighbours in the masonry layout.'
      : index % 4 === 1 ? null : 'A real API-shaped project used by automated tests.',
    html_url: `https://github.com/${owner}/project-${id}`,
    homepage: index % 4 === 2 ? 'https://example.com/home' : null,
    language: ['TypeScript', 'Rust', 'Python'][index % 3],
    topics: index % 2 === 0 ? ['react', 'developer-tools', 'cli'] : [],
    stargazers_count: 60_000 - (id % 1000) * 7,
    forks_count: 120 + index, subscribers_count: 300 + index, watchers_count: 60_000, open_issues_count: 4,
    license: index % 4 === 3 ? null : { spdx_id: 'MIT', name: 'MIT License' },
    created_at: `202${index % 2}-01-0${(index % 9) + 1}T00:00:00Z`,
    updated_at: '2025-06-01T00:00:00Z',
    pushed_at: new Date(STARTED_AT - index * 86_400_000).toISOString(),
    default_branch: 'main', size: 2048,
  };
}

/** A saved repository the way the local library stores it. */
function savedBookmark(id: number, note = '', status = 'to_learn') {
  return {
    repository: {
      id, name: `kept-${id}`, fullName: `octocat/kept-${id}`, owner: 'octocat',
      ownerAvatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4', description: 'A saved project',
      htmlUrl: `https://github.com/octocat/kept-${id}`, homepage: null, language: 'Rust', topics: [],
      stars: 12, forks: 2, watchers: 3, openIssues: 0, license: null,
      createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z', pushedAt: '2024-01-01T00:00:00Z',
      defaultBranch: 'main', size: 1,
    },
    note, status, bookmarkedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

interface RecordedSearch { query: string; sort: string | null; page: string }

interface GitHubMock {
  /** Every `/search/repositories` request, oldest first. */
  searches: () => RecordedSearch[];
  /** Pathnames of every request to the API, oldest first. */
  requests: () => string[];
}

/** CORS-visible headers that let the page read GitHub's quota and validation answers. */
const EXPOSED = 'ETag, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Used, X-RateLimit-Resource';
const quotaHeaders = (remaining: number) => ({
  'x-ratelimit-limit': '10', 'x-ratelimit-remaining': String(remaining),
  'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600), 'x-ratelimit-used': String(10 - remaining), 'x-ratelimit-resource': 'search',
});
const jsonHeaders = (headers: Record<string, string> = {}) => ({ 'access-control-allow-origin': '*', 'access-control-expose-headers': EXPOSED, ...headers });

function fulfillJson(route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) {
  return route.fulfill({ status, contentType: 'application/json', headers: jsonHeaders(headers), body: JSON.stringify(body) });
}

/** The body of one default search page: eight repositories whose ids are unique to the page and stream. */
function searchBody(url: URL, itemsPerPage = 8, totalCount = 400) {
  const pageNumber = Number(url.searchParams.get('page') ?? 1);
  // The two streams of the "All" channel must not return the same repositories.
  const stream = url.searchParams.get('sort') === 'stars' ? 500 : 0;
  const items = Array.from({ length: itemsPerPage }, (_, index) => dto(pageNumber * 1000 + stream + index, index % 3 === 0 ? 'another-owner' : 'octocat', index));
  return { total_count: totalCount, incomplete_results: false, items };
}

async function mockGitHub(page: Page, options: { readme?: string | null; search?: (route: Route, url: URL) => Promise<void> } = {}): Promise<GitHubMock> {
  const searches: RecordedSearch[] = [];
  const requests: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(API)) return;
    const url = new URL(request.url());
    requests.push(url.pathname);
    if (url.pathname === '/search/repositories') searches.push({ query: url.searchParams.get('q') ?? '', sort: url.searchParams.get('sort'), page: url.searchParams.get('page') ?? '1' });
  });

  await page.route(`${API}/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/search/repositories') {
      return options.search ? options.search(route, url) : fulfillJson(route, searchBody(url), 200, { etag: `"page-${url.searchParams.get('page') ?? 1}-${url.searchParams.get('sort')}"`, ...quotaHeaders(9) });
    }
    if (path === '/rate_limit') {
      return fulfillJson(route, { resources: { core: { limit: 60, remaining: 59, reset: 1798215791, used: 1 }, search: { limit: 10, remaining: 9, reset: 1798212251, used: 1 } } });
    }
    const match = path.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
    if (match) {
      const [, owner, name, suffix] = match;
      const id = Number(name.split('-').pop()) || 1;
      const readme = options.readme === undefined ? README : options.readme;
      if (suffix === '/readme') {
        return readme === null ? fulfillJson(route, { message: 'Not Found' }, 404) : fulfillJson(route, { content: Buffer.from(readme, 'utf8').toString('base64'), encoding: 'base64' });
      }
      if (suffix === '/languages') return fulfillJson(route, { TypeScript: 7000, Rust: 3000 });
      if (suffix === '/contributors') return fulfillJson(route, [{ login: 'octocat', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4', contributions: 42, html_url: 'https://github.com/octocat' }]);
      if (!suffix) return fulfillJson(route, { ...dto(id, owner, 0), name, full_name: `${owner}/${name}` }, 200, { etag: `"repo-${id}"`, ...quotaHeaders(9) });
    }
    return fulfillJson(route, { message: 'Not Found' }, 404);
  });
  for (const origin of ['https://opengraph.githubassets.com', 'https://avatars.githubusercontent.com', 'https://raw.githubusercontent.com']) {
    await page.route(`${origin}/**`, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  }
  return { searches: () => searches, requests: () => requests };
}

/** A quota-exhausted answer exactly like GitHub's. */
const rateLimited = (route: Route) => route.fulfill({
  status: 403, contentType: 'application/json',
  headers: jsonHeaders(quotaHeaders(0)),
  body: JSON.stringify({ message: 'API rate limit exceeded' }),
});

/** Uncaught exceptions and real console errors. Blocked resources are not counted. */
function watchForErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(`console: ${message.text()}`);
  });
  return errors;
}

/** Starts the browser with a library the way a returning user would have it. */
async function returningUser(page: Page, state: Record<string, unknown> = {}, preferences: Record<string, unknown> = {}) {
  await page.addInitScript(([key, value]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
  }, [STORAGE_KEY, {
    bookmarks: {}, collections: [], items: [], history: [], searches: [],
    ...state,
    preferences: { theme: 'dark', interests: [], sidebarCollapsed: false, onboardingComplete: true, historyLimit: 500, cacheLimitMb: 250, ...preferences },
  }] as const);
}

/** External links must leave the app; record them instead of opening tabs. */
async function recordExternalLinks(page: Page) {
  await page.addInitScript(() => {
    const opened: string[] = [];
    Object.assign(window, { __opened: opened, open: (url: string | URL) => { opened.push(String(url)); return null; } });
  });
}

const nav = (page: Page, id: string) => page.locator(`[data-nav="${id}"]`);
const main = (page: Page) => page.locator('#main-content');
const feed = (page: Page, testId = 'discover-feed') => page.getByTestId(testId);
const totalItems = (page: Page, testId = 'discover-feed') => feed(page, testId).getAttribute('data-total-items');
const card = (page: Page, fullName: string) => page.locator(`[data-repository="${fullName}"]`);
/**
 * Only cards near the viewport are mounted. A card further down the feed exists as a placeholder
 * (keyed by repository id) until it is scrolled into view, which is what this does first.
 */
async function reveal(page: Page, fullName: string) {
  const id = fullName.slice(fullName.lastIndexOf('/') + 1).replace('project-', '');
  await page.locator(`[data-masonry-item="${id}"]`).scrollIntoViewIfNeeded();
  return card(page, fullName);
}
const panel = (page: Page) => page.getByTestId('repository-panel');
const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });
const state = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>, STORAGE_KEY);
const savedNote = async (page: Page, fullName: string) => ((await state(page)).bookmarks as Record<string, { note: string }>)[fullName].note;

/** Waits until the feed has stopped asking GitHub for more pages; scrolling can trigger pagination. */
async function settleRequests(page: Page, github: GitHubMock) {
  let previous = -1;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const current = github.requests().length;
    if (current === previous) return;
    previous = current;
    await page.waitForTimeout(300);
  }
}

async function arriveAtFeed(page: Page) {
  await expect(feed(page)).toBeVisible();
  await expect.poll(async () => Number(await totalItems(page))).toBeGreaterThanOrEqual(16);
}

async function openProject(page: Page, fullName: string) {
  await (await reveal(page, fullName)).getByRole('heading').click();
  await expect(panel(page).getByTestId('readme')).toBeVisible();
}

async function saveFromCard(page: Page, fullName: string) {
  await (await reveal(page, fullName)).getByRole('button', { name: `Save ${fullName} to favorites` }).click();
  await expect(card(page, fullName).getByRole('button', { name: `Remove ${fullName} from favorites` })).toBeVisible();
}

test.describe('first launch and discovery', () => {
  test('asks only for optional interests, then loads the mixed feed from the official API', async ({ page }) => {
    const github = await mockGitHub(page);
    const errors = watchForErrors(page);
    await page.goto('/');

    await expect(page.getByTestId('onboarding')).toBeVisible();
    await expect(page.getByText('No account required')).toBeVisible();
    await expect(page.getByText('AI is always optional')).toBeVisible();
    expect(github.requests()).toEqual([]);

    await page.getByRole('button', { name: /skip for now/i }).click();
    await expect(page.getByRole('heading', { name: 'Find something worth building.' })).toBeVisible();
    await arriveAtFeed(page);
    // The first screen costs exactly two searches: freshly pushed projects and widely adopted ones.
    const queries = github.searches();
    expect(queries.slice(0, 2).map((search) => search.query)).toEqual(['stars:>=1000', `stars:>=500 pushed:>=${daysAgo(30)}`]);
    // Anything after that is the feed filling the viewport with further pages.
    expect(queries.slice(2).every((search) => Number(search.page) >= 2)).toBe(true);
    await expect(page.getByTestId('github-status')).toContainText('searches left');
    await expect(page.locator('.repo-cover-preview[data-loaded]').first()).toBeAttached();
    expect((await state(page)).preferences).toMatchObject({ onboardingComplete: true, interests: [] });
    expect(errors).toEqual([]);
  });

  test('interests chosen at launch personalise the first screen and can be changed later', async ({ page }) => {
    const github = await mockGitHub(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Python', exact: true }).click();
    await page.getByRole('button', { name: 'Rust', exact: true }).click();
    await page.getByRole('button', { name: /start exploring/i }).click();

    await expect(feed(page)).toBeVisible();
    expect(github.searches().map((search) => search.query).slice(0, 2)).toEqual(['python stars:>=50', `stars:>=500 pushed:>=${daysAgo(30)}`]);
    await page.getByRole('button', { name: /why these projects/i }).click();
    const explainer = page.getByTestId('recommendation-explainer');
    await expect(explainer).toContainText('Ranking runs on this device using public repository metadata');
    await expect(explainer).toContainText('Personalized for:');
    await explainer.getByRole('button', { name: /Rust/ }).click();
    await expect(explainer).not.toContainText('Personalized for: Rust');
    expect((await state(page)).preferences).toMatchObject({ interests: ['python'] });
  });

  test('the masonry feed paginates on scroll without duplicates or overflow', async ({ page }) => {
    const github = await mockGitHub(page);
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);

    expect(Number(await feed(page).getAttribute('data-columns'))).toBeGreaterThanOrEqual(3);
    // True masonry: cards interlock, so they do not all start on the same row line.
    const tops = await page.locator('[data-testid="discover-feed"] [data-masonry-item]').evaluateAll((elements) =>
      elements.slice(0, 12).map((element) => Math.round(element.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBeGreaterThan(2);

    for (let round = 0; round < 2; round += 1) {
      await main(page).evaluate((element) => element.scrollTo(0, element.scrollHeight));
      await expect.poll(async () => Number(await totalItems(page))).toBeGreaterThanOrEqual(24 + 8 * round);
    }
    await expect.poll(async () => Number(await totalItems(page))).toBeGreaterThanOrEqual(32);
    expect(github.searches().map((search) => search.page)).toContain('2');
    // Read the count and the placed items together: pages keep arriving while the end of the feed is near.
    const layout = await feed(page).evaluate((element) => ({
      total: Number(element.getAttribute('data-total-items')),
      keys: [...element.querySelectorAll('[data-masonry-item]')].map((item) => item.getAttribute('data-masonry-item')),
    }));
    expect(new Set(layout.keys).size).toBe(layout.keys.length);
    expect(layout.keys.length).toBe(layout.total);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('full-size pages grow beyond 48 items and advance both streams without skipping page 2', async ({ page }) => {
    const github = await mockGitHub(page, {
      search: (route, url) => fulfillJson(route, searchBody(url, 30)),
    });
    await returningUser(page);
    await page.goto('/');
    await expect(feed(page)).toHaveAttribute('data-total-items', '60');
    for (const size of [90, 120]) {
      await main(page).evaluate((element) => element.scrollTo(0, element.scrollHeight));
      await expect(feed(page)).toHaveAttribute('data-total-items', String(size));
    }
    expect(github.searches().slice(2).map(({ sort, page }) => [sort, page])).toEqual([['stars', '2'], ['updated', '2']]);
    expect(await feed(page).locator('[data-masonry-item]').count()).toBe(120);
  });

  test('rejects an inverted star range locally and accepts any whole star count', async ({ page }) => {
    const github = await mockGitHub(page);
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);
    await nav(page, 'search').click();
    await page.getByRole('button', { name: 'Filters' }).click();
    await page.getByLabel('Minimum stars').fill('91');
    await page.getByLabel('Maximum stars').fill('41');
    await expect(page.getByRole('alert')).toContainText('Maximum stars');
    expect(github.searches().every(({ query }) => !query.includes('91..41'))).toBe(true);
    await page.getByLabel('Maximum stars').fill('123');
    await page.getByLabel('Maximum stars').press('Enter');
    await expect.poll(() => github.searches().at(-1)?.query).toBe('stars:91..123');
  });

  test('channels send the queries they promise', async ({ page }) => {
    const github = await mockGitHub(page);
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);

    const channels: Array<[string, string]> = [
      ['AI', 'artificial intelligence stars:>=100 topic:machine-learning'],
      ['Agent', 'agent stars:>=20 topic:ai-agents'],
      ['Python', 'language:Python stars:>=500'],
      ['C++', 'language:C++ stars:>=300'],
      ['Web', 'stars:>=300 topic:web'],
      ['DevTools', 'stars:>=100 topic:developer-tools'],
      ['Robotics', 'stars:>=20 topic:robotics'],
    ];
    for (const [label, query] of channels) {
      await page.getByRole('tab', { name: label, exact: true }).click();
      await expect(page.getByRole('tab', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect.poll(() => github.searches().at(-1)?.query).toBe(query);
    }
    await expect(feed(page)).toBeVisible();
  });

  test('trending ranks by current totals for a period; latest orders by date on this device', async ({ page }) => {
    const github = await mockGitHub(page);
    await returningUser(page);
    await page.goto('/');

    await nav(page, 'trending').click();
    await expect(feed(page, 'trending-feed')).toBeVisible();
    await expect(page.getByTestId('trending-explainer')).toContainText('does not estimate growth');
    await expect.poll(() => github.searches().at(-1)?.query).toBe(`stars:>=50 pushed:>=${daysAgo(7)}`);
    await expect.poll(() => github.searches().at(-1)?.sort).toBe('stars');

    await page.getByRole('radio', { name: 'Forks' }).click();
    await expect.poll(() => github.searches().at(-1)?.sort).toBe('forks');
    await page.getByRole('radio', { name: 'This month' }).click();
    await expect.poll(() => github.searches().at(-1)?.query).toBe(`stars:>=50 pushed:>=${daysAgo(30)}`);
    await page.getByRole('radio', { name: 'Today' }).click();
    await expect.poll(() => github.searches().at(-1)?.query).toBe(`stars:>=50 pushed:>=${daysAgo(0)}`);

    await nav(page, 'latest').click();
    await expect(feed(page, 'latest-feed')).toBeVisible();
    await expect(page.locator('[data-mode="created"]')).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => github.searches().at(-1)?.query).toBe(`stars:>=3 created:>=${daysAgo(30)}`);
    await expect(page.getByText("GitHub's search API cannot sort by this date directly")).toBeVisible();

    await page.locator('[data-mode="pushed"]').click();
    await expect.poll(() => github.searches().at(-1)?.query).toBe(`stars:>=100 pushed:>=${daysAgo(14)}`);
    // The mock pushed index 0 most recently, so local ordering puts it first and reverses on request.
    const firstRepository = () => page.locator('[data-testid="latest-feed"] [data-repository]').first().getAttribute('data-repository');
    await expect.poll(firstRepository).toBe('another-owner/project-1000');
    await page.getByRole('button', { name: /Change order, currently newest first/ }).click();
    await expect.poll(firstRepository).toBe('octocat/project-1007');
  });
});

test.describe('search', () => {
  test('combines keywords and filters into one official query, and remembers it locally', async ({ page }) => {
    const github = await mockGitHub(page);
    await returningUser(page);
    const errors = watchForErrors(page);
    await page.goto('/');
    await arriveAtFeed(page);
    const beforeOpening = github.searches().length;
    await nav(page, 'search').click();

    // Opening the page costs nothing: no request until there is something to search for.
    await expect(page.getByTestId('recent-searches')).toBeVisible();
    expect(github.searches().length).toBe(beforeOpening);

    await page.getByRole('textbox', { name: 'Search keywords' }).fill('local first');
    await expect(feed(page, 'search-feed')).toBeVisible();
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page.getByLabel('Language').fill('Rust');
    await page.getByLabel('Minimum stars').fill('500');
    await page.getByLabel('Topics').fill('cli, dev tools');

    const expected = 'local first language:Rust stars:>=500 topic:cli topic:"dev tools"';
    await expect(page.getByTestId('search-summary')).toContainText(expected);
    await expect.poll(() => github.searches().at(-1)?.query).toBe(expected);
    await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('3');
    await expect.poll(async () => Number(await feed(page, 'search-feed').getAttribute('data-total-items'))).toBeGreaterThanOrEqual(8);

    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByTestId('recent-searches')).toContainText('local first · language:Rust · ★≥500 · #cli #dev tools');
    // Exactly two searches were run: the keyword alone, and the keyword with its filters.
    const recorded = ((await state(page)).searches as unknown[]).length;
    expect(recorded).toBe(2);
    await page.getByTestId('recent-searches').getByRole('button', { name: /local first · language:Rust/ }).click();
    await expect(feed(page, 'search-feed')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Search keywords' })).toHaveValue('local first');
    // Re-running a remembered search does not record it a second time.
    expect(((await state(page)).searches as unknown[]).length).toBe(recorded);
    expect(errors).toEqual([]);
  });

  test('reports the real total and the 1,000-result ceiling of GitHub search', async ({ page }) => {
    await mockGitHub(page, { search: async (route, url) => fulfillJson(route, searchBody(url, 30, 50_000)) });
    await returningUser(page);
    await page.goto('/');
    await nav(page, 'search').click();
    await page.getByRole('textbox', { name: 'Search keywords' }).fill('agent');
    await expect(page.getByTestId('search-summary')).toContainText('repositories found');
    await expect(page.getByTestId('search-cap-note')).toHaveText('· GitHub search can show at most 1,000 of them');
  });

  test('Ctrl+K starts a search from anywhere', async ({ page }) => {
    const github = await mockGitHub(page);
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);

    await page.keyboard.press('Control+k');
    await expect(page.getByRole('textbox', { name: 'Search GitHub repositories' })).toBeFocused();
    await page.keyboard.type('rust cli');
    await page.keyboard.press('Enter');
    await expect(feed(page, 'search-feed')).toBeVisible();
    await expect.poll(() => github.searches().at(-1)?.query).toBe('rust cli');
    await expect(page.getByRole('textbox', { name: 'Search keywords' })).toHaveValue('rust cli');
  });

  test('a search with no results says so and never shows unrelated projects', async ({ page }) => {
    await mockGitHub(page, { search: async (route) => fulfillJson(route, { total_count: 0, incomplete_results: false, items: [] }) });
    await returningUser(page);
    await page.goto('/');
    await nav(page, 'search').click();
    await page.getByRole('textbox', { name: 'Search keywords' }).fill('nothing-matches-this');
    await expect(page.getByText('No matching repositories')).toBeVisible();
    await expect(page.locator('[data-repository]')).toHaveCount(0);
  });
});

test.describe('the project panel', () => {
  test('renders an untrusted README safely, resolves its links and spends requests only when asked', async ({ page, context }) => {
    const github = await mockGitHub(page);
    await returningUser(page);
    await recordExternalLinks(page);
    const errors = watchForErrors(page);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await arriveAtFeed(page);

    const target = await reveal(page, 'octocat/project-1001');
    await settleRequests(page, github);
    const before = github.requests().length;
    await target.getByRole('heading').click();
    await expect(panel(page)).toBeVisible();
    const readme = panel(page).getByTestId('readme');
    await expect(readme).toBeVisible();
    // Opening a project never refetches its metadata: apart from the feed paginating in the background,
    // which scrolls independently, the only request is the README itself.
    expect(github.requests().slice(before).filter((path) => path !== '/search/repositories')).toEqual(['/repos/octocat/project-1001/readme']);

    await expect(readme.locator('strong')).toHaveText('mocked official API');
    await expect(readme.locator('pre code')).toHaveText('const items: Array<string> = [];\nif (a < b && b > c) { run(); }');
    expect(await readme.locator('script, style, iframe, form, input, [onerror]').count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned)).toBeUndefined();
    await expect(readme.getByAltText('logo')).toHaveAttribute('width', '80');
    await expect(readme.getByRole('img', { name: 'Completed task' })).toBeVisible();
    await expect(readme.getByRole('link', { name: 'Contributing' })).toHaveAttribute('href', 'https://github.com/octocat/project-1001/blob/main/CONTRIBUTING.md');
    await expect(readme.getByRole('link', { name: 'Unsafe' })).toHaveCount(0);
    await expect(readme.getByRole('heading', { name: 'Guide' })).toHaveAttribute('id', 'user-content-guide');

    await readme.getByRole('button', { name: 'Copy code to clipboard' }).click();
    await expect(readme.getByRole('button', { name: 'Copy code to clipboard' })).toHaveText('Copied');
    // The Windows clipboard stores text with CRLF line endings.
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.replace(/\r\n/g, '\n')).toBe('const items: Array<string> = [];\nif (a < b && b > c) { run(); }');

    // Links leave the app for the system handler; the window itself stays where it is.
    await readme.getByRole('link', { name: 'Site' }).click();
    expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual(['https://example.com/docs']);
    expect(page.url()).toBe('http://127.0.0.1:1420/');

    // Overview facts are fetched only when the tab is opened.
    const afterReadme = github.requests().length;
    await panel(page).getByRole('tab', { name: 'Overview' }).click();
    const overview = panel(page).getByTestId('overview-tab');
    await expect(overview).toContainText('TypeScript');
    await expect(overview).toContainText('octocat');
    expect(github.requests().slice(afterReadme).sort()).toEqual(['/repos/octocat/project-1001/contributors', '/repos/octocat/project-1001/languages']);
    expect(errors).toEqual([]);
  });

  test('says so when a repository has no README', async ({ page }) => {
    await mockGitHub(page, { readme: null });
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);
    await (await reveal(page, 'octocat/project-1001')).getByRole('heading').click();
    await expect(panel(page).getByText('No README available')).toBeVisible();
    await expect(panel(page).getByTestId('readme')).toHaveCount(0);
  });

  test('notes, favorites and AI insights work in the panel while the feed keeps its place', async ({ page }) => {
    const github = await mockGitHub(page);
    await returningUser(page);
    const errors = watchForErrors(page);
    await page.goto('/');
    await arriveAtFeed(page);

    // Mark one feed card, then make sure it is still the same element after the panel closes.
    await page.locator('[data-testid="discover-feed"] [data-masonry-item]').first().evaluate((element) => { element.setAttribute('data-test-marker', 'kept'); });
    await (await reveal(page, 'octocat/project-1002')).getByRole('heading').click();
    await expect(panel(page).getByTestId('readme')).toBeVisible();
    const scrollTop = await main(page).evaluate((element) => element.scrollTop);
    await expect(main(page)).toHaveAttribute('aria-hidden', 'true');

    await panel(page).getByRole('tab', { name: 'Notes' }).click();
    await panel(page).getByLabel('Notes', { exact: true }).fill('Revisit after the 2.0 release');
    await panel(page).getByLabel('Learning status').selectOption('learning');
    await panel(page).getByTestId('save-notes').click();
    await expect(page.getByText('Notes and learning status saved')).toBeVisible();
    await expect(panel(page).getByTestId('panel-save')).toContainText('Saved');

    // AI runs only after an explicit confirmation, and the Mock never touches the network.
    await settleRequests(page, github);
    const beforeAnalysis = github.requests().length;
    await panel(page).getByRole('tab', { name: /AI insights/ }).click();
    const generate = panel(page).getByTestId('run-analysis');
    await expect(generate).toBeDisabled();
    await expect(panel(page)).toContainText('Nothing is sent over the network');
    await panel(page).getByRole('checkbox').check();
    await generate.click();
    const result = panel(page).getByTestId('analysis-result');
    await expect(result).toBeVisible();
    await expect(result).toContainText('GitHubNote never executes commands suggested by a model');
    expect(github.requests().length).toBe(beforeAnalysis);

    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(page.locator('[data-testid="discover-feed"] [data-test-marker="kept"]')).toHaveCount(1);
    expect(await main(page).evaluate((element) => element.scrollTop)).toBe(scrollTop);
    await expect(main(page)).toHaveAttribute('aria-hidden', 'false');

    expect(await state(page)).toMatchObject({ bookmarks: { 'octocat/project-1002': { note: 'Revisit after the 2.0 release', status: 'learning' } } });
    expect(((await state(page)).history as unknown[]).length).toBe(1);
    expect(errors).toEqual([]);
  });
});

test.describe('the library', () => {
  test('saving from a card persists, and removing a favorite with a note asks first', async ({ page }) => {
    await mockGitHub(page);
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);

    await saveFromCard(page, 'octocat/project-1001');
    await expect(nav(page, 'favorites')).toContainText('1');

    await nav(page, 'favorites').click();
    const row = page.locator('[data-favorite="octocat/project-1001"]');
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Edit notes for project-1001' }).click();
    const editor = dialog(page, 'Notes · project-1001');
    await editor.getByLabel('Private notes').fill('Notes I would not want to lose');
    await editor.getByLabel('Learning status').selectOption('completed');
    await editor.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.locator('[data-favorite="octocat/project-1001"] [data-status="completed"]')).toBeVisible();

    // A favorite that carries a note is never deleted on a single click.
    await row.getByRole('button', { name: 'Remove project-1001 from favorites' }).click();
    const confirm = dialog(page, 'Remove this favorite?');
    await expect(confirm).toContainText('“Notes I would not want to lose”');
    await confirm.getByRole('button', { name: 'Keep favorite' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(row).toBeVisible();

    await row.getByRole('button', { name: 'Remove project-1001 from favorites' }).click();
    await confirm.getByRole('button', { name: 'Remove favorite' }).click();
    await expect(row).toHaveCount(0);
    await expect(page.getByText('Your library is ready for ideas')).toBeVisible();
  });

  test('collections organize favorites, can be reordered and never delete the projects', async ({ page }) => {
    await mockGitHub(page);
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);

    await saveFromCard(page, 'octocat/project-1001');
    await saveFromCard(page, 'octocat/project-1002');
    await (await reveal(page, 'octocat/project-1001')).getByTestId('collection-menu-trigger').click();
    await page.getByRole('menuitem', { name: /New collection/ }).click();
    await dialog(page, 'New collection').getByLabel('Name').fill('Reading list');
    await page.getByRole('button', { name: 'Create & add' }).click();
    await expect(page.getByText('Collection created and project-1001 added')).toBeVisible();

    await nav(page, 'collections').click();
    await expect(page.getByTestId('collections-grid')).toContainText('1 project');
    await page.getByRole('button', { name: 'New collection', exact: true }).click();
    await dialog(page, 'Create a collection').getByLabel('Name').fill('Archive');
    await page.getByRole('button', { name: 'Create collection', exact: true }).click();
    await expect(page.getByTestId('collection-detail')).toContainText('Archive');

    await page.getByRole('button', { name: 'All collections' }).click();
    await page.getByRole('button', { name: 'Open collection Reading list' }).click();
    const items = page.getByTestId('collection-items');
    await expect(items.locator('[data-collection-item]')).toHaveCount(1);
    await items.getByRole('combobox', { name: 'Move project-1001 to another collection' }).selectOption({ label: 'Archive' });
    await expect(items.locator('[data-collection-item]')).toHaveCount(0);
    await expect(page.getByText('This collection is empty')).toBeVisible();

    await page.getByRole('button', { name: 'All collections' }).click();
    await expect(page.getByTestId('collections-grid')).toContainText('Archive');
    await page.getByRole('button', { name: 'Delete Reading list' }).click();
    await dialog(page, 'Delete this collection?').getByRole('button', { name: 'Delete collection' }).click();
    await expect(page.getByRole('button', { name: 'Delete Archive' })).toBeVisible();

    await nav(page, 'favorites').click();
    await expect(page.locator('[data-favorite]')).toHaveCount(2);
  });

  test('collections keep a manual order across a restart', async ({ page }) => {
    await mockGitHub(page);
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);

    await saveFromCard(page, 'octocat/project-1001');
    await (await reveal(page, 'octocat/project-1001')).getByTestId('collection-menu-trigger').click();
    await page.getByRole('menuitem', { name: /New collection/ }).click();
    await dialog(page, 'New collection').getByLabel('Name').fill('Ordered');
    await page.getByRole('button', { name: 'Create & add' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await saveFromCard(page, 'octocat/project-1002');
    await (await reveal(page, 'octocat/project-1002')).getByTestId('collection-menu-trigger').click();
    await page.getByRole('menuitem', { name: /^Ordered/ }).click();
    await expect(page.getByText('Added to “Ordered”')).toBeVisible();

    const order = () => page.getByTestId('collection-items').locator('[data-collection-item]').evaluateAll((elements) => elements.map((element) => element.getAttribute('data-collection-item')));
    await nav(page, 'collections').click();
    await page.getByRole('button', { name: 'Open collection Ordered' }).click();
    await expect.poll(order).toEqual(['octocat/project-1001', 'octocat/project-1002']);
    await page.getByTestId('collection-items').getByRole('button', { name: 'Move octocat/project-1001 down' }).click();
    await expect.poll(order).toEqual(['octocat/project-1002', 'octocat/project-1001']);

    await page.reload();
    await nav(page, 'collections').click();
    await page.getByRole('button', { name: 'Open collection Ordered' }).click();
    await expect.poll(order).toEqual(['octocat/project-1002', 'octocat/project-1001']);
  });

  test('browsing history lists opened projects and clears only itself', async ({ page }) => {
    await mockGitHub(page);
    await returningUser(page, { bookmarks: { 'octocat/kept-1': savedBookmark(1, 'must survive') } });
    await page.goto('/');
    await arriveAtFeed(page);
    for (const name of ['octocat/project-1001', 'octocat/project-1002']) {
      await openProject(page, name);
      await page.keyboard.press('Escape');
      await expect(panel(page)).toHaveCount(0);
    }
    await nav(page, 'history').click();
    await expect(page.locator('[data-history-item]')).toHaveCount(2);
    await page.locator('[data-history-item]').first().getByRole('button', { name: /Open octocat\/project-1002 again/ }).click();
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByTestId('clear-history').click();
    await dialog(page, 'Clear all browsing history?').getByRole('button', { name: 'Clear history' }).click();
    await expect(page.getByText('No browsing history yet')).toBeVisible();
    await nav(page, 'favorites').click();
    await expect(page.locator('[data-favorite="octocat/kept-1"]')).toContainText('must survive');
  });
});

test.describe('settings, backup and connection states', () => {
  test('appearance, quota and cache clearing behave as described', async ({ page }) => {
    const github = await mockGitHub(page);
    await returningUser(page, { bookmarks: { 'octocat/kept-1': savedBookmark(1, 'not cache') } });
    await page.goto('/');
    await arriveAtFeed(page);
    const darkBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    await nav(page, 'settings').click();
    await expect(page.getByRole('heading', { name: 'Appearance & interests' })).toBeVisible();
    await page.getByRole('radio', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveClass(/light/);
    const lightBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(lightBackground).not.toBe(darkBackground);
    expect((await state(page)).preferences).toMatchObject({ theme: 'light' });

    await page.locator('[data-settings-section="github"]').click();
    const grid = page.getByTestId('quota-grid');
    await expect(grid).toContainText('60 / hour');
    await expect(grid).toContainText('10 / minute');
    await expect(page.getByText('Anonymous', { exact: true })).toBeVisible();
    expect(github.requests().filter((path) => path === '/rate_limit').length).toBeGreaterThanOrEqual(1);

    await page.locator('[data-settings-section="storage"]').click();
    await page.getByTestId('clear-cache').click();
    await dialog(page, 'Clear the GitHub cache?').getByRole('button', { name: 'Clear cache' }).click();
    await expect(page.getByText(/Favorites and notes were not touched/)).toBeVisible();
    await nav(page, 'favorites').click();
    await expect(page.locator('[data-favorite="octocat/kept-1"]')).toContainText('not cache');
  });

  test('backup export contains the library and no credentials; restore previews before replacing', async ({ page }) => {
    await mockGitHub(page);
    await returningUser(page, { bookmarks: { 'octocat/kept-1': savedBookmark(1, 'back me up', 'learning') } });
    await page.goto('/');
    await arriveAtFeed(page);
    await nav(page, 'settings').click();
    await page.locator('[data-settings-section="backup"]').click();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-backup').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^githubnote-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const exported = JSON.parse(readFileSync((await download.path()) as string, 'utf8')) as { bookmarks: unknown[] } & Record<string, unknown>;
    expect(exported).toMatchObject({ version: 1, app: 'GitHubNote' });
    expect(exported.bookmarks).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toMatch(/api.?key|secret|token|sk-[a-z0-9]/i);

    // A different library is previewed first and replaces the current one only after confirmation.
    const incoming = { ...exported, bookmarks: [savedBookmark(1, 'restored from file', 'completed')] };
    const choose = async (contents: string) => {
      const chooser = page.waitForEvent('filechooser');
      await page.getByTestId('import-backup').click();
      await (await chooser).setFiles({ name: 'githubnote-backup-2026-01-01.json', mimeType: 'application/json', buffer: Buffer.from(contents) });
    };
    await choose(JSON.stringify(incoming));
    await expect(page.getByTestId('backup-preview')).toContainText('Backup validated — ready to restore');
    expect(await savedNote(page, 'octocat/kept-1')).toBe('back me up');

    await page.getByRole('button', { name: /Review and restore/ }).click();
    await dialog(page, 'Replace your library with this backup?').getByRole('button', { name: 'Restore backup' }).click();
    await expect(page.getByText('Backup restored')).toBeVisible();
    expect(await savedNote(page, 'octocat/kept-1')).toBe('restored from file');

    // A file that is not a backup is refused and changes nothing.
    await choose('{"hello": "world"}');
    await expect(page.getByText(/This file is not a valid GitHubNote backup/)).toBeVisible();
    expect(await savedNote(page, 'octocat/kept-1')).toBe('restored from file');
  });

  test('a rate limit is stated explicitly and never papered over with invented projects', async ({ page }) => {
    await mockGitHub(page, { search: async (route) => { await rateLimited(route); } });
    const errors = watchForErrors(page);
    await returningUser(page);
    await page.goto('/');

    await expect(page.getByText('GitHub needs a short break')).toBeVisible();
    await expect(page.getByText(/search rate limit was reached/)).toBeVisible();
    await expect(page.locator('[data-repository]')).toHaveCount(0);
    await expect(page.getByTestId('rate-limit-status')).toContainText('search limit reached');
    expect(errors).toEqual([]);
  });

  test('a server error offers a retry that works once GitHub recovers', async ({ page }) => {
    let failing = true;
    const github = await mockGitHub(page, {
      search: async (route, url) => {
        if (failing) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'upstream failure' }) });
        return fulfillJson(route, searchBody(url));
      },
    });
    await returningUser(page);
    await page.goto('/');

    await expect(page.getByText('Could not load projects')).toBeVisible();
    await expect(page.getByText(/upstream failure/)).toBeVisible();
    failing = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await arriveAtFeed(page);
    expect(github.searches().length).toBeGreaterThan(2);
  });

  test('when the quota runs out later, cached pages stay readable and the reader is told', async ({ page }) => {
    let limited = false;
    await mockGitHub(page, {
      search: async (route, url) => {
        if (limited) return rateLimited(route);
        return fulfillJson(route, searchBody(url), 200, { etag: `"page-${url.searchParams.get('page') ?? 1}-${url.searchParams.get('sort')}"`, ...quotaHeaders(9) });
      },
    });
    await page.clock.install();
    await returningUser(page);
    await page.goto('/');
    await arriveAtFeed(page);

    // Six minutes later the cached first page is stale, and GitHub now refuses to refresh it.
    limited = true;
    await page.clock.fastForward('06:00');
    await page.getByRole('tab', { name: 'Python', exact: true }).click();
    await expect(page.getByText('GitHub needs a short break')).toBeVisible();
    await page.getByRole('tab', { name: 'All', exact: true }).click();

    // The projects loaded earlier stay on screen under a banner that explains the situation.
    await expect(page.getByText("GitHub's rate limit was reached")).toBeVisible({ timeout: 12_000 });
    await expect.poll(async () => Number(await totalItems(page))).toBeGreaterThanOrEqual(16);
    await expect(feed(page)).toBeVisible();
  });

  test('offline, the personal library and cached pages stay available', async ({ page, context }) => {
    await mockGitHub(page);
    await returningUser(page, { bookmarks: { 'octocat/kept-1': savedBookmark(1, 'offline note') } });
    await page.goto('/');
    await arriveAtFeed(page);

    await context.setOffline(true);
    await expect(page.getByText('Offline · local library available')).toBeVisible();
    await expect(page.getByText("You're offline")).toBeVisible();
    await expect(feed(page)).toBeVisible();

    await nav(page, 'favorites').click();
    await expect(page.locator('[data-favorite="octocat/kept-1"]')).toContainText('offline note');
    await nav(page, 'search').click();
    await page.getByRole('textbox', { name: 'Search keywords' }).fill('anything');
    await expect(page.getByText('No saved copy of this page')).toBeVisible();
    await expect(page.locator('[data-repository]')).toHaveCount(0);

    await context.setOffline(false);
    await expect(page.getByTestId('github-status')).toBeVisible();
  });

  test('everything personal survives a restart', async ({ page }) => {
    await mockGitHub(page);
    await page.goto('/');
    await page.getByRole('button', { name: /skip for now/i }).click();
    await arriveAtFeed(page);
    await saveFromCard(page, 'octocat/project-1001');
    await openProject(page, 'octocat/project-1001');
    await panel(page).getByRole('tab', { name: 'Notes' }).click();
    await panel(page).getByLabel('Notes', { exact: true }).fill('Still here after a restart');
    await panel(page).getByLabel('Learning status').selectOption('completed');
    await panel(page).getByTestId('save-notes').click();
    await expect(page.getByText('Notes and learning status saved')).toBeVisible();
    await page.keyboard.press('Escape');
    await nav(page, 'settings').click();
    await page.getByRole('radio', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveClass(/light/);

    await page.reload();
    await expect(page.locator('html')).toHaveClass(/light/);
    await expect(page.getByTestId('onboarding')).toHaveCount(0);
    await arriveAtFeed(page);
    await expect((await reveal(page, 'octocat/project-1001')).getByRole('button', { name: 'Remove octocat/project-1001 from favorites' })).toHaveAttribute('aria-pressed', 'true');
    await nav(page, 'favorites').click();
    await expect(page.locator('[data-favorite="octocat/project-1001"]')).toContainText('Still here after a restart');
    await expect(page.locator('[data-favorite="octocat/project-1001"] [data-status="completed"]')).toBeVisible();
    await nav(page, 'history').click();
    await expect(page.locator('[data-history-item="octocat/project-1001"]')).toBeVisible();
  });
});

test.describe('window sizes', () => {
  test('the minimum window stays usable without horizontal scrolling', async ({ page }) => {
    await mockGitHub(page);
    await returningUser(page);
    await page.setViewportSize({ width: 1100, height: 720 });
    await page.goto('/');
    await arriveAtFeed(page);

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(Number(await feed(page).getAttribute('data-columns'))).toBeGreaterThanOrEqual(2);
    await expect(nav(page, 'favorites')).toBeVisible();
    await openProject(page, 'octocat/project-1001');
    const panelBox = await panel(page).boundingBox();
    expect(panelBox).not.toBeNull();
    expect(panelBox?.width).toBeLessThanOrEqual(1100);
    expect(panelBox?.height).toBeLessThanOrEqual(720);
  });
});
