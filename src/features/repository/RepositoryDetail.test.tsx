import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RepositoryDetail } from './RepositoryDetail';
import { WebBackend } from '@/services/web-backend';
import { openExternal } from '@/lib/open-external';
import { useAppStore } from '@/stores/app-store';
import { installGitHubMock, json } from '@/test/github-mock';
import { renderWithProviders } from '@/test/render';
import { repositoryFixture } from '@/test/fixtures';

vi.mock('@/lib/open-external', () => ({ openExternal: vi.fn().mockResolvedValue(undefined) }));

const readmePath = '/repos/octocat/project-1/readme';
const panel = () => within(screen.getByRole('dialog', { name: 'octocat/project-1 details' }));
const requestedPaths = (calls: Array<{ url: string }>) => calls.map((call) => new URL(call.url).pathname);

describe('repository detail panel', () => {
  it('looks up the subscriber count when search repeats the star total', async () => {
    const { calls } = installGitHubMock();
    renderWithProviders(<RepositoryDetail repository={repositoryFixture(1, { watchers: 12346 })} />);
    expect(panel().queryByTitle('12,346 watchers')).toBeNull();
    expect(await panel().findByTitle('789 watchers')).toBeInTheDocument();
    expect(requestedPaths(calls)).toContain('/repos/octocat/project-1');
  });

  it('opens as a dialog, records the visit and loads the README from the official API', async () => {
    const { calls } = installGitHubMock({ readme: '# Octocat project\n\nA README body.' });
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);

    expect(panel().getByRole('heading', { level: 1 })).toHaveTextContent('project-1');
    expect(panel().getByTitle('12,346 stars')).toBeInTheDocument();
    expect(panel().getByTitle('456 forks')).toBeInTheDocument();
    expect(panel().getByTitle('789 watchers')).toBeInTheDocument();
    expect(panel().getByRole('button', { name: 'Open on GitHub' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign in|log in/i })).toBeNull();

    expect(await panel().findByTestId('readme')).toHaveTextContent('A README body.');
    expect(panel().getByRole('button', { name: 'octocat' })).toHaveAttribute('title', 'View the owner on GitHub');

    // Opening costs exactly one request: the metadata on the card is reused, not refetched.
    expect(requestedPaths(calls)).toEqual([readmePath]);
    await waitFor(async () => expect(await new WebBackend().listHistory()).toHaveLength(1));
  });

  it('spends extra requests only when the reader opens the Overview tab', async () => {
    const user = userEvent.setup();
    const { calls } = installGitHubMock();
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);
    await screen.findByTestId('readme');
    expect(calls).toHaveLength(1);

    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    const overview = await screen.findByTestId('overview-tab');
    expect(await within(overview).findByText('octocat')).toBeInTheDocument();
    expect(within(overview).getByTitle('TypeScript 70.0%')).toBeInTheDocument();
    expect(within(overview).getByTitle('octocat · 42 contributions')).toBeInTheDocument();
    expect(within(overview).getByText('Repository facts')).toBeInTheDocument();
    expect(requestedPaths(calls)).toEqual([readmePath, '/repos/octocat/project-1/languages', '/repos/octocat/project-1/contributors']);
    // Switching back does not request anything again.
    await user.click(screen.getByRole('tab', { name: 'README' }));
    expect(screen.getByTestId('readme')).toBeInTheDocument();
    expect(calls).toHaveLength(3);
  });

  it('turns topic chips into an in-app search', async () => {
    const user = userEvent.setup();
    installGitHubMock();
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);
    await user.click(panel().getByRole('button', { name: '#react' }));
    expect(useAppStore.getState()).toMatchObject({ page: 'search', searchQuery: 'topic:react' });
  });

  it('saves notes together with a learning status and favorites the repository first', async () => {
    const user = userEvent.setup();
    installGitHubMock();
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);
    await screen.findByTestId('readme');
    await user.click(screen.getByRole('tab', { name: 'Notes' }));

    const save = screen.getByTestId('save-notes');
    expect(save).toBeDisabled();
    expect(screen.getByText(/Saving notes adds this project to your favorites/)).toBeInTheDocument();
    const notes = screen.getByLabelText('Notes');
    await user.type(notes, 'Great local-first toolkit');
    await user.selectOptions(screen.getByLabelText('Learning status'), 'learning');
    expect(save).toBeEnabled();
    await user.click(save);

    await waitFor(async () => {
      const [bookmark] = await new WebBackend().listBookmarks();
      expect(bookmark).toMatchObject({ note: 'Great local-first toolkit', status: 'learning' });
    });
    await waitFor(() => expect(screen.getByTestId('panel-save')).toHaveTextContent('Saved'));

    // Ctrl+Enter saves too, and the saved note is still there after leaving and returning.
    await user.type(notes, ' — revisit next week');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(async () => expect((await new WebBackend().listBookmarks())[0].note).toBe('Great local-first toolkit — revisit next week'));
    await user.click(screen.getByRole('tab', { name: 'README' }));
    await user.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(screen.getByLabelText('Notes')).toHaveValue('Great local-first toolkit — revisit next week');
  });

  it('toggles the favorite from the panel header', async () => {
    const user = userEvent.setup();
    installGitHubMock();
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);
    await screen.findByTestId('readme');

    await user.click(screen.getByTestId('panel-save'));
    await waitFor(() => expect(screen.getByTestId('panel-save')).toHaveTextContent('Saved'));
    expect(screen.getByTestId('panel-save')).toHaveAttribute('aria-pressed', 'true');
    expect(await new WebBackend().listBookmarks()).toHaveLength(1);

    await user.click(screen.getByTestId('panel-save'));
    await waitFor(() => expect(screen.getByTestId('panel-save')).toHaveTextContent('Save'));
    expect(await new WebBackend().listBookmarks()).toHaveLength(0);
  });

  it('closes with Escape or the close button, but not while typing notes', async () => {
    const user = userEvent.setup();
    installGitHubMock();
    useAppStore.setState({ selectedRepository: repositoryFixture() });
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);
    await screen.findByTestId('readme');

    await user.click(screen.getByRole('tab', { name: 'Notes' }));
    await user.click(screen.getByLabelText('Notes'));
    await user.keyboard('{Escape}');
    expect(useAppStore.getState().selectedRepository).not.toBeNull();

    await user.click(screen.getByRole('heading', { level: 1 }));
    await user.keyboard('{Escape}');
    expect(useAppStore.getState().selectedRepository).toBeNull();

    useAppStore.setState({ selectedRepository: repositoryFixture() });
    await user.click(screen.getByRole('button', { name: 'Close details' }));
    expect(useAppStore.getState().selectedRepository).toBeNull();
  });

  it('opens the repository and its homepage in the browser, never in the app', async () => {
    const user = userEvent.setup();
    installGitHubMock();
    renderWithProviders(<RepositoryDetail repository={repositoryFixture(1, { homepage: 'https://example.com/home' })} />);
    await user.click(panel().getByRole('button', { name: 'Open on GitHub' }));
    await user.click(panel().getByRole('button', { name: /example\.com\/home/ }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/octocat/project-1');
    expect(openExternal).toHaveBeenCalledWith('https://example.com/home');
  });

  it('says plainly when a repository has no README', async () => {
    const user = userEvent.setup();
    installGitHubMock({ readme: null });
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);
    expect(await screen.findByText('No README available')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open repository on GitHub' }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/octocat/project-1');
  });

  it('shows a failure with a working retry instead of an empty panel', async () => {
    const user = userEvent.setup();
    let failing = true;
    const { calls } = installGitHubMock({
      routes: {
        [readmePath]: () => (failing ? json({ message: ' upstream failure ' }, 500) : json({ content: btoa('# Back again'), encoding: 'base64' })),
      },
    });
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);
    expect(await screen.findByText('README could not be loaded', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText(/upstream failure/)).toBeInTheDocument();

    failing = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Back again' })).toBeInTheDocument();
    // README requests retry a server error once (two tries per attempt): the first attempt and
    // its single query retry both fail, and the manual retry succeeds on its first try.
    expect(calls).toHaveLength(5);
  }, 15_000);

  it('stops immediately on a rate limit and explains why', async () => {
    installGitHubMock({
      routes: {
        [readmePath]: () => json({ message: 'API rate limit exceeded' }, 403, {
          'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600), 'x-ratelimit-used': '60',
        }),
      },
    });
    renderWithProviders(<RepositoryDetail repository={repositoryFixture()} />);
    expect(await screen.findByText('GitHub needs a short break')).toBeInTheDocument();
    expect(screen.getByText(/rate limit was reached/)).toBeInTheDocument();
    // Quota errors are never retried: retrying cannot help and only burns more budget.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(screen.getByText('GitHub needs a short break')).toBeInTheDocument();
  });
});
