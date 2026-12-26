import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SearchPage, activeFilterCount, describeSearch, isSearchEnabled, parseTopics } from './SearchPage';
import { ToastViewport } from '@/components/ui/toast';
import { useAppStore } from '@/stores/app-store';
import { installGitHubMock, json } from '@/test/github-mock';
import { readWebState, renderWithProviders } from '@/test/render';
import { defaultSearchFilters, repositoryDtoFixture } from '@/test/fixtures';

const searchPath = '/search/repositories';
const cards = () => [...document.querySelectorAll('[data-repository]')].map((element) => element.getAttribute('data-repository'));
const searchCalls = (calls: Array<{ url: string }>) => calls.filter((call) => new URL(call.url).pathname === searchPath).map((call) => new URL(call.url).searchParams);

function renderPage() {
  const user = userEvent.setup();
  renderWithProviders(<><SearchPage /><ToastViewport /></>);
  return user;
}

async function typeKeywords(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(screen.getByRole('textbox', { name: 'Search keywords' }), text);
  return screen.findByTestId('search-feed', {}, { timeout: 4000 });
}

describe('search helpers', () => {
  it('never sends an empty search and counts the filters in use', () => {
    const blank = { ...defaultSearchFilters, query: '' };
    expect(isSearchEnabled(blank)).toBe(false);
    expect(isSearchEnabled({ ...blank, query: '   ' })).toBe(false);
    expect(isSearchEnabled({ ...defaultSearchFilters, language: 'Rust' })).toBe(true);
    expect(isSearchEnabled({ ...defaultSearchFilters, topics: ['cli'] })).toBe(true);
    expect(activeFilterCount({ ...defaultSearchFilters, language: 'Rust', minStars: 500, topics: ['a', 'b'], query: 'ignored' })).toBe(3);
    expect(activeFilterCount({ ...defaultSearchFilters, minStars: 0, maxStars: undefined })).toBe(0);
  });

  it('describes a past search the way it was run', () => {
    expect(describeSearch({ query: ' local first ', filters: { ...defaultSearchFilters, language: 'Rust', minStars: 500, topics: ['cli', 'dev-tools'] } }))
      .toBe('local first · language:Rust · ★≥500 · #cli #dev-tools');
    expect(describeSearch({ query: '', filters: defaultSearchFilters })).toBe('All repositories');
  });

  it('parses a typed topic list without mangling names', () => {
    expect(parseTopics('cli, "dev tools" ,, react,,')).toEqual(['cli', 'dev tools', 'react']);
    expect(parseTopics('   ')).toEqual([]);
    expect(parseTopics('cli,')).toEqual(['cli']);
  });
});

describe('repository search', () => {
  it('preserves the original search and filters when retrying an error', async () => {
    let failing = true;
    const { calls } = installGitHubMock({ routes: {
      [searchPath]: () => failing ? json({ message: 'Unavailable' }, 403)
        : json({ items: [repositoryDtoFixture()], total_count: 1, incomplete_results: false }),
    } });
    useAppStore.getState().startSearch('agent', true);
    const user = renderPage();
    expect(await screen.findByTestId('search-filters')).toBeVisible();
    await user.type(screen.getByLabelText('Language'), 'Rust');
    await waitFor(() => expect(searchCalls(calls).at(-1)?.get('q')).toBe('agent language:Rust'));
    failing = false;
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('search-feed')).toBeVisible();
    expect(searchCalls(calls).slice(-2).map(params => params.get('q'))).toEqual(['agent language:Rust', 'agent language:Rust']);
  });

  it('sends nothing until there is something to search for', async () => {
    const { calls } = installGitHubMock();
    renderPage();
    expect(await screen.findByTestId('recent-searches')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('searches the official API as the reader types and shows the exact query', async () => {
    const { calls } = installGitHubMock({ totalCount: 432 });
    const user = renderPage();
    await typeKeywords(user, 'local-first');

    expect(cards()).toHaveLength(6);
    expect(screen.getByTestId('search-summary')).toHaveTextContent('432 repositories found');
    expect(screen.queryByTestId('search-cap-note')).toBeNull();
    expect(screen.getByTitle('The exact query sent to GitHub\'s search API')).toHaveTextContent('local-first');
    expect(searchCalls(calls)).toHaveLength(1);
    expect(searchCalls(calls)[0].get('q')).toBe('local-first');
    expect(screen.queryByTestId('search-filters')).toBeNull();
  });

  it('reports the real total and says plainly that GitHub search stops at 1,000 results', async () => {
    installGitHubMock({ totalCount: 50_000 });
    const user = renderPage();
    await typeKeywords(user, 'agent');
    const summary = screen.getByTestId('search-summary');
    expect(summary).toHaveTextContent(/50\s*k repositories found/i);
    expect(summary).toHaveTextContent('GitHub search can show at most 1,000 of them');
    expect(screen.queryByTestId('end-of-feed')).toBeNull();
  });

  it('combines filters into one query and keeps them visible', async () => {
    const { calls } = installGitHubMock();
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: /^filters/i }));
    const filters = screen.getByTestId('search-filters');
    await user.type(within(filters).getByLabelText('Language'), 'Rust');
    await user.type(within(filters).getByLabelText('Minimum stars'), '500');
    await user.type(within(filters).getByLabelText('Topics'), 'cli, "dev tools"');

    await waitFor(() => expect(searchCalls(calls).at(-1)?.get('q')).toBe('language:Rust stars:>=500 topic:cli topic:"dev tools"'));
    expect(screen.getByRole('button', { name: /^filters/i })).toHaveTextContent('3');
    expect(screen.getByTestId('search-summary')).toHaveTextContent('language:Rust stars:>=500 topic:cli topic:"dev tools"');
    expect(await screen.findByTestId('search-feed', {}, { timeout: 4000 })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(await screen.findByTestId('recent-searches')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Search keywords' })).toHaveValue('');
    // Reset clears the filters but leaves the panel open for the next search.
    const cleared = screen.getByTestId('search-filters');
    expect(within(cleared).getByLabelText('Language')).toHaveValue('');
    expect(within(cleared).getByLabelText('Topics')).toHaveValue('');
    expect(screen.getByRole('button', { name: /^filters/i })).not.toHaveTextContent(/\d/);
    // With nothing left to search for, there is nothing left to reset.
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  it('remembers searches on this device and re-runs them from the list', async () => {
    const { calls } = installGitHubMock();
    const user = renderPage();
    await typeKeywords(user, 'cli tool');
    await waitFor(() => expect(readWebState().searches[0]).toMatchObject({ query: 'cli tool' }));
    expect(readWebState().searches[0].filters).toMatchObject({ sort: 'best-match', order: 'desc' });

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(await screen.findByTestId('recent-searches')).toHaveTextContent('cli tool');

    const before = searchCalls(calls).length;
    await user.click(screen.getByRole('button', { name: 'cli tool' }));
    expect(await screen.findByTestId('search-feed', {}, { timeout: 4000 })).toBeInTheDocument();
    // The same search twice is one entry, and its results are still cached, so no new request is needed.
    expect(searchCalls(calls).length).toBe(before);
    expect(readWebState().searches).toHaveLength(1);
  });

  it('takes over a search started from the global bar or a topic chip', async () => {
    const { calls } = installGitHubMock();
    useAppStore.setState({ page: 'search', searchQuery: 'topic:react' });
    renderPage();
    await screen.findByTestId('search-feed', {}, { timeout: 4000 });
    expect(screen.getByRole('textbox', { name: 'Search keywords' })).toHaveValue('topic:react');
    expect(searchCalls(calls)[0].get('q')).toBe('topic:react');
  });

  it('says so when nothing matched, without filling the page with other projects', async () => {
    installGitHubMock({ searchItems: [], totalCount: 0 });
    const user = renderPage();
    await user.type(screen.getByRole('textbox', { name: 'Search keywords' }), 'nothing-matches-this');
    expect(await screen.findByText('No matching repositories', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(cards()).toEqual([]);
  });

  it('is honest about created-date sorting being applied to the loaded results', async () => {
    installGitHubMock();
    const user = renderPage();
    await typeKeywords(user, 'agent');
    await user.click(screen.getByRole('button', { name: /^filters/i }));
    await user.selectOptions(screen.getByLabelText('Sort by'), 'created');
    expect(await screen.findByTestId('created-sort-note')).toHaveTextContent("GitHub's search API cannot sort by creation date");
    // A new sort is a new search: results follow once GitHub has answered.
    expect(await screen.findByTestId('search-feed', {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('stops at a rate limit and explains when it resets, instead of retrying', async () => {
    const reset = Math.floor(Date.now() / 1000) + 600;
    const { calls } = installGitHubMock({
      routes: {
        [searchPath]: () => json({ message: 'API rate limit exceeded' }, 403, {
          'x-ratelimit-limit': '10', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset), 'x-ratelimit-used': '10', 'x-ratelimit-resource': 'search',
        }),
      },
    });
    const user = renderPage();
    await user.type(screen.getByRole('textbox', { name: 'Search keywords' }), 'agent');
    expect(await screen.findByText('GitHub needs a short break', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText(/search rate limit was reached/)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(searchCalls(calls)).toHaveLength(1);
  });
});
