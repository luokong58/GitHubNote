import { describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { backend } from '@/services/backend';
import { useNetworkStore } from '@/stores/network-store';
import { useAppStore } from '@/stores/app-store';
import { installGitHubMock } from '@/test/github-mock';
import { bookmarkFixture, collectionFixture, readWebState, renderWithProviders, seedWebState } from '@/test/render';
import { repositoryFixture } from '@/test/fixtures';

type MockCall = { url: string };
const searchQueries = (calls: MockCall[]) => calls
  .filter((call) => new URL(call.url).pathname === '/search/repositories')
  .map((call) => new URL(call.url).searchParams.get('q'));
const feedCards = () => [...document.querySelectorAll('[data-testid="discover-feed"] [data-repository]')].map((element) => element.getAttribute('data-repository'));
const navigation = () => screen.getByRole('complementary', { name: 'Main navigation' });

function startApp() {
  const user = userEvent.setup();
  renderWithProviders(<App />);
  return user;
}

async function arriveAtFeed() {
  const feed = await screen.findByTestId('discover-feed', {}, { timeout: 4000 });
  await waitFor(() => expect(feed.getAttribute('data-total-items')).toBe('6'));
}

describe('the application', () => {
  it('starts with an optional welcome and then loads the mixed feed from the official API', async () => {
    const { calls } = installGitHubMock();
    const user = startApp();

    // No account and no key are requested; nothing is fetched before the reader arrives.
    expect(await screen.findByTestId('onboarding')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: /skip for now/i }));

    await arriveAtFeed();
    expect(feedCards()).toHaveLength(6);
    // The "All" channel spends exactly two searches on the first screen: fresh projects and widely adopted ones.
    expect(searchQueries(calls)).toEqual(['stars:>=1000', expect.stringMatching(/^stars:>=500 pushed:>=\d{4}-\d{2}-\d{2}$/)]);
    expect(readWebState().preferences.onboardingComplete).toBe(true);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Find something worth building.');
  });

  it('takes a returning user straight to the feed and switches channels on request', async () => {
    const { calls } = installGitHubMock();
    seedWebState();
    const user = startApp();
    await arriveAtFeed();
    expect(screen.queryByTestId('onboarding')).toBeNull();

    for (const name of ['All', 'Agent', 'Python', 'C++', 'Web', 'DevTools', 'Robotics', 'Trending', 'Recently Updated']) {
      expect(screen.getByRole('tab', { name })).toBeInTheDocument();
    }
    await user.click(screen.getByRole('tab', { name: 'AI' }));
    expect(screen.getByRole('tab', { name: 'AI' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(searchQueries(calls).at(-1)).toBe('artificial intelligence stars:>=100 topic:machine-learning'));
    expect(await screen.findByTestId('discover-feed')).toHaveAttribute('data-total-items', '6');

    await user.click(screen.getByRole('tab', { name: 'Python' }));
    await waitFor(() => expect(searchQueries(calls).at(-1)).toBe('language:Python stars:>=500'));
  });

  it('explains why projects are recommended, without claiming a hidden model', async () => {
    installGitHubMock();
    seedWebState();
    const user = startApp();
    await arriveAtFeed();

    await user.click(screen.getByRole('button', { name: /why these projects/i }));
    const explainer = screen.getByTestId('recommendation-explainer');
    for (const signal of ['Matches your interests', 'Related to your favorites', 'Recently pushed', 'Community adoption', 'Already viewed']) {
      expect(explainer).toHaveTextContent(signal);
    }
    expect(explainer).toHaveTextContent('Ranking runs on this device using public repository metadata. GitHub receives search terms and project requests, including interests used as search terms.');
    expect(screen.getByRole('button', { name: /choose interests/i })).toBeInTheDocument();
  });

  it('navigates every page from the sidebar and shows library counts', async () => {
    installGitHubMock();
    const list = collectionFixture(4, 'Reading list', [repositoryFixture(1)]);
    seedWebState({
      bookmarks: { 'octocat/project-1': bookmarkFixture(repositoryFixture(1), 'a note') },
      collections: [list.collection],
      items: list.items,
    });
    const user = startApp();
    await arriveAtFeed();

    const nav = navigation();
    expect(await within(nav).findByRole('button', { name: /^favorites/i })).toHaveTextContent('1');
    expect(within(nav).getByRole('button', { name: /^collections/i })).toHaveTextContent('1');

    await user.click(within(nav).getByRole('button', { name: /^history/i }));
    expect(await screen.findByText('No browsing history yet')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: /^history/i })).toHaveAttribute('aria-current', 'page');

    await user.click(within(nav).getByRole('button', { name: /^favorites/i }));
    expect(await screen.findByText('octocat/project-1')).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /^collections/i }));
    expect(await screen.findByText('Reading list')).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /^trending/i }));
    expect(await screen.findByTestId('trending-feed', {}, { timeout: 4000 })).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /^latest/i }));
    expect(await screen.findByTestId('latest-feed', {}, { timeout: 4000 })).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: /^settings/i }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
  });

  it('starts a search from anywhere with Ctrl+K', async () => {
    const { calls } = installGitHubMock();
    seedWebState();
    const user = startApp();
    await arriveAtFeed();

    await user.keyboard('{Control>}k{/Control}');
    const globalSearch = screen.getByRole('textbox', { name: 'Search GitHub repositories' });
    expect(globalSearch).toHaveFocus();
    await user.type(globalSearch, 'rust cli');
    await user.keyboard('{Enter}');

    expect(useAppStore.getState().page).toBe('search');
    expect(screen.getByRole('textbox', { name: 'Search keywords' })).toHaveValue('rust cli');
    await waitFor(() => expect(searchQueries(calls)).toContain('rust cli'));
    expect(await screen.findByTestId('search-feed', {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('collapses the sidebar and remembers it', async () => {
    installGitHubMock();
    seedWebState();
    const user = startApp();
    await arriveAtFeed();

    await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(navigation()).toHaveAttribute('data-collapsed', 'true');
    expect(within(navigation()).queryByText('Favorites')).toBeNull();
    await waitFor(() => expect(readWebState().preferences.sidebarCollapsed).toBe(true));

    await user.click(within(navigation()).getByRole('button', { name: 'Favorites' }));
    expect(await screen.findByText('Your library is ready for ideas')).toBeInTheDocument();
  });

  it('opens Settings on a requested section once, and on its default section afterwards', async () => {
    installGitHubMock();
    seedWebState();
    const user = startApp();
    await arriveAtFeed();

    await user.click(within(navigation()).getByRole('button', { name: /AI, on your terms/ }));
    expect(await screen.findByRole('radiogroup', { name: 'AI providers' })).toBeInTheDocument();

    await user.click(within(navigation()).getByRole('button', { name: /^discover/i }));
    await arriveAtFeed();
    await user.click(within(navigation()).getByRole('button', { name: /^settings/i }));
    expect(await screen.findByRole('heading', { name: 'Appearance & interests' })).toBeInTheDocument();
  });
});

describe('connection status', () => {
  it('shows the anonymous search allowance and the moment it runs out', async () => {
    installGitHubMock();
    seedWebState();
    const user = startApp();
    await arriveAtFeed();

    expect(await screen.findByTestId('github-status')).toHaveTextContent('9 searches left');
    expect(screen.queryByTestId('rate-limit-status')).toBeNull();

    act(() => {
      useNetworkStore.setState({
        rateLimits: { search: { limit: 10, remaining: 0, reset: Math.floor(Date.now() / 1000) + 125, used: 10, resource: 'search' } },
      });
    });
    expect(await screen.findByTestId('rate-limit-status')).toHaveTextContent(/search limit reached · 2:0\d/);

    // The pill leads straight to the quota details.
    await user.click(screen.getByTestId('rate-limit-status'));
    expect(await screen.findByTestId('quota-grid')).toBeInTheDocument();
  });

  it('keeps the personal library readable offline and says so', async () => {
    const { calls } = installGitHubMock();
    seedWebState({ bookmarks: { 'octocat/project-1': bookmarkFixture(repositoryFixture(1), 'offline note') } });
    const user = startApp();
    await arriveAtFeed();
    const requestsWhileOnline = calls.length;

    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(await screen.findByText('Offline · local library available')).toBeInTheDocument();
    const banner = screen.getByText("You're offline").closest('.feed-banner');
    expect(banner).toHaveTextContent('Showing pages saved on this device');
    expect(feedCards()).toHaveLength(6);

    await user.click(within(navigation()).getByRole('button', { name: /^favorites/i }));
    expect(await screen.findByText('octocat/project-1')).toBeInTheDocument();
    expect(document.querySelector('[data-favorite] [data-status]')).toHaveTextContent('To Learn');
    expect(screen.getByText(/offline note/)).toBeInTheDocument();
    expect(calls).toHaveLength(requestsWhileOnline);

    act(() => { window.dispatchEvent(new Event('online')); });
    expect(await screen.findByTestId('github-status')).toBeInTheDocument();
  });
});

describe('the project panel', () => {
  it('opens above the feed, keeps the feed mounted and records the visit', async () => {
    installGitHubMock();
    seedWebState();
    const user = startApp();
    await arriveAtFeed();
    const before = feedCards();

    await user.click(screen.getByRole('button', { name: 'Open octocat/project-1' }));
    expect(await screen.findByTestId('repository-panel')).toBeInTheDocument();
    expect(await screen.findByTestId('readme')).toBeInTheDocument();
    expect(feedCards()).toEqual(before);
    expect(screen.getByTestId('app-shell').querySelector('main')).toHaveAttribute('aria-hidden', 'true');

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('repository-panel')).toBeNull());
    expect(feedCards()).toEqual(before);
    // The page behind the panel is available to assistive technology again.
    expect(screen.getByTestId('app-shell').querySelector('main')).toHaveAttribute('aria-hidden', 'false');
    expect(readWebState().history).toHaveLength(1);
  });

  it('saves a project from the feed and reflects it on the card and in the sidebar', async () => {
    installGitHubMock();
    seedWebState();
    const user = startApp();
    await arriveAtFeed();

    await user.click(screen.getByRole('button', { name: 'Save octocat/project-2 to favorites' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove octocat/project-2 from favorites' })).toHaveAttribute('aria-pressed', 'true'));
    expect(readWebState().bookmarks['octocat/project-2']).toBeDefined();
    expect(await within(navigation()).findByRole('button', { name: /^favorites\s*1$/i })).toBeInTheDocument();
  });
});

describe('resilience', () => {
  it('refuses to start on a broken library, without touching any data, and recovers on retry', async () => {
    const broken = vi.spyOn(backend, 'getPreferences').mockRejectedValue(new Error('database is locked'));
    const user = startApp();
    expect(await screen.findByText('GitHubNote could not open its local library', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText(/database is locked/)).toHaveTextContent('Your data has not been modified');
    expect(screen.queryByTestId('app-shell')).toBeNull();

    broken.mockRestore();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('onboarding', {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('applies the saved theme to the whole window', async () => {
    installGitHubMock();
    seedWebState({}, { theme: 'light' });
    const user = startApp();
    await arriveAtFeed();
    expect(document.documentElement).toHaveClass('light');

    await user.click(within(navigation()).getByRole('button', { name: /^settings/i }));
    await user.click(await screen.findByRole('radio', { name: 'Dark' }));
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(document.documentElement).not.toHaveClass('light');
  });
});
