import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsPage } from './SettingsPage';
import { INTEREST_TAGS, MAX_INTERESTS } from './interests';
import { createBackup, parseBackup } from '@/services/backup';
import { githubClient } from '@/services/github';
import { saveTextFile, pickTextFile } from '@/lib/file-transfer';
import { ConfirmHost } from '@/components/ui/confirm';
import { ToastViewport } from '@/components/ui/toast';
import { useAppStore } from '@/stores/app-store';
import { bookmarkFixture, collectionFixture, readWebState, renderWithProviders, seedWebState, WEB_STATE_KEY } from '@/test/render';
import { defaultSearchFilters, repositoryFixture } from '@/test/fixtures';
import { installGitHubMock } from '@/test/github-mock';

vi.mock('@/lib/file-transfer', () => ({ saveTextFile: vi.fn().mockResolvedValue(true), pickTextFile: vi.fn().mockResolvedValue(null) }));

type Section = 'appearance' | 'github' | 'ai' | 'storage' | 'backup' | 'about';

function openSettings(section: Section = 'appearance') {
  useAppStore.setState({ settingsSection: section });
  const user = userEvent.setup();
  renderWithProviders(<><SettingsPage /><ConfirmHost /><ToastViewport /></>);
  return user;
}

describe('settings', () => {
  it('switches the theme and remembers it', async () => {
    seedWebState();
    const user = openSettings('appearance');
    expect(await screen.findByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('radio', { name: 'Light' }));
    await waitFor(() => expect(readWebState().preferences.theme).toBe('light'));
    expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
  });

  it('lets interests be changed later, within the same limit as onboarding', async () => {
    const firstTwelve = INTEREST_TAGS.slice(0, MAX_INTERESTS).map((tag) => tag.id);
    seedWebState({}, { interests: firstTwelve });
    const user = openSettings('appearance');
    const picker = await screen.findByTestId('interest-picker');
    const overflow = within(picker).getByRole('button', { name: INTEREST_TAGS[MAX_INTERESTS].label });

    await user.click(overflow);
    expect(within(picker).getAllByRole('button', { pressed: true })).toHaveLength(MAX_INTERESTS);
    expect(readWebState().preferences.interests).toHaveLength(MAX_INTERESTS);

    await user.click(within(picker).getByRole('button', { name: INTEREST_TAGS[0].label }));
    await waitFor(() => expect(readWebState().preferences.interests).toHaveLength(MAX_INTERESTS - 1));
    await user.click(overflow);
    await waitFor(() => expect(readWebState().preferences.interests).toHaveLength(MAX_INTERESTS));
    expect(readWebState().preferences.interests).toContain(INTEREST_TAGS[MAX_INTERESTS].id);
  });

  it('changes the history and cache limits', async () => {
    seedWebState();
    const user = openSettings('storage');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Browsing history limit' }), '5000');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Cache size limit' }), '1024');
    await waitFor(() => expect(readWebState().preferences).toMatchObject({ historyLimit: 5000, cacheLimitMb: 1024 }));
  });
});

describe('GitHub API settings', () => {
  it('shows the anonymous quota from the official API and asks for no credentials', async () => {
    const { calls } = installGitHubMock();
    openSettings('github');
    const grid = await screen.findByTestId('quota-grid');
    await waitFor(() => expect(within(grid).getByText('59')).toBeInTheDocument());
    expect(within(grid).getByText('9')).toBeInTheDocument();
    expect(within(grid).getByText('60 / hour')).toBeInTheDocument();
    expect(within(grid).getByText('10 / minute')).toBeInTheDocument();
    expect(screen.getByText('Online')).toBeInTheDocument();
    expect(screen.getByText('Anonymous')).toBeInTheDocument();
    expect(screen.getByText(/Not available in this version/)).toBeInTheDocument();
    // Checking the quota is free, and it is the only request this page makes.
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual(['/rate_limit']);
    for (const query of [/token/i, /password/i, /secret/i, /sign in/i]) expect(screen.queryByLabelText(query)).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('reports a failed quota check instead of showing made-up numbers', async () => {
    installGitHubMock({ routes: { '/rate_limit': () => new Response(JSON.stringify({ message: 'Service unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } }) } });
    openSettings('github');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('quota-grid')).toHaveTextContent('not reported yet');
    expect(screen.getByTestId('quota-grid')).not.toHaveTextContent('59');
  });
});

describe('storage settings', () => {
  it('clears only the disposable cache, after asking', async () => {
    installGitHubMock({ totalCount: 30 });
    await githubClient.search({ ...defaultSearchFilters, query: 'agent' });
    expect(await githubClient.cache.sizeBytes()).toBeGreaterThan(0);
    seedWebState({ bookmarks: { 'octocat/project-1': bookmarkFixture(repositoryFixture(), 'a note that outlives the cache') } });
    const user = openSettings('storage');
    await screen.findByText(/GitHub response cache/);

    await user.click(screen.getByTestId('clear-cache'));
    let dialog = await screen.findByRole('dialog', { name: 'Clear the GitHub cache?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await githubClient.cache.sizeBytes()).toBeGreaterThan(0);

    await user.click(screen.getByTestId('clear-cache'));
    dialog = await screen.findByRole('dialog', { name: 'Clear the GitHub cache?' });
    await user.click(within(dialog).getByRole('button', { name: 'Clear cache' }));
    expect(await screen.findByText(/Favorites and notes were not touched/)).toBeInTheDocument();
    expect(await githubClient.cache.sizeBytes()).toBe(0);
    expect(readWebState().bookmarks['octocat/project-1'].note).toBe('a note that outlives the cache');
  });
});

describe('backup and restore', () => {
  function library() {
    const projects = [repositoryFixture(1), repositoryFixture(2)];
    const list = collectionFixture(7, 'From the backup', projects);
    return {
      bookmarks: [bookmarkFixture(projects[0], 'restored note', 'completed'), bookmarkFixture(projects[1])],
      collections: [list.collection],
      collectionItems: list.items,
      history: [{ repository: projects[0], viewedAt: '2026-02-01T10:00:00.000Z' }],
      preferences: { theme: 'light', historyLimit: 1000 },
    };
  }

  it('does not claim that a cancelled export succeeded', async () => {
    seedWebState();
    vi.mocked(saveTextFile).mockResolvedValueOnce(false);
    const user = openSettings('backup');
    await user.click(await screen.findByTestId('export-backup'));
    await waitFor(() => expect(saveTextFile).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/Backup exported/)).toBeNull();
  });

  it('exports a backup file that contains the library and no credentials', async () => {
    seedWebState({ bookmarks: { 'octocat/project-1': bookmarkFixture(repositoryFixture(), 'private note') } });
    const user = openSettings('backup');
    await user.click(await screen.findByTestId('export-backup'));

    await waitFor(() => expect(saveTextFile).toHaveBeenCalledTimes(1));
    const [contents, name] = vi.mocked(saveTextFile).mock.calls[0];
    expect(name).toMatch(/^githubnote-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const data = parseBackup(contents);
    expect(data).toMatchObject({ version: 1, app: 'GitHubNote' });
    expect(data.bookmarks.map((bookmark) => bookmark.repository.fullName)).toEqual(['octocat/project-1']);
    expect(data.bookmarks[0]).toMatchObject({ note: 'private note', status: 'to_learn' });
    expect(contents).not.toMatch(/api.?key|secret|token|sk-[a-z0-9]/i);
    expect(await screen.findByText('Backup exported. API keys are never included.')).toBeInTheDocument();
  });

  it('previews a backup before restoring it, then replaces the library in one go', async () => {
    seedWebState({ bookmarks: { 'octocat/project-9': bookmarkFixture(repositoryFixture(9), 'replaced by the backup') } }, { theme: 'dark', historyLimit: 500 });
    const incoming = library();
    vi.mocked(pickTextFile).mockResolvedValue({ name: 'githubnote-backup-2026-02-01.json', contents: createBackup(incoming) });
    const user = openSettings('backup');
    await user.click(await screen.findByTestId('import-backup'));

    const preview = await screen.findByTestId('backup-preview');
    expect(preview).toHaveTextContent('Backup validated — ready to restore');
    // Nothing is replaced until the reader confirms.
    expect(readWebState().bookmarks['octocat/project-9']).toBeDefined();

    await user.click(within(preview).getByRole('button', { name: /Review and restore/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Replace your library with this backup?' });
    await user.click(within(dialog).getByRole('button', { name: 'Restore backup' }));
    await waitFor(() => expect(Object.keys(readWebState().bookmarks).sort()).toEqual(['octocat/project-1', 'octocat/project-2']));
    expect(readWebState().bookmarks['octocat/project-1']).toMatchObject({ note: 'restored note', status: 'completed' });
    expect(readWebState().collections.map((collection) => collection.name)).toEqual(['From the backup']);
    expect(readWebState().items.map((item) => item.repositoryId)).toEqual([1, 2]);
    expect(readWebState().history).toHaveLength(1);
    expect(readWebState().preferences).toMatchObject({ theme: 'light', historyLimit: 1000 });
    expect(await screen.findByText('Backup restored')).toBeInTheDocument();
    expect(screen.queryByTestId('backup-preview')).toBeNull();
  });

  it('refuses files that are not valid backups and leaves the library alone', async () => {
    seedWebState({ bookmarks: { 'octocat/project-9': bookmarkFixture(repositoryFixture(9), 'keep me') } });
    const user = openSettings('backup');
    const importButton = await screen.findByTestId('import-backup');

    vi.mocked(pickTextFile).mockResolvedValue({ name: 'notes.json', contents: '{"hello": "world"}' });
    await user.click(importButton);
    expect(await screen.findByText(/This file is not a valid GitHubNote backup/)).toBeInTheDocument();
    expect(screen.queryByTestId('backup-preview')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    await waitFor(() => expect(screen.queryByText(/This file is not a valid GitHubNote backup/)).toBeNull());

    // A structurally valid file that tries to smuggle an unsafe link into the library.
    const tampered = JSON.parse(createBackup(library())) as { bookmarks: Array<{ repository: { htmlUrl: string } }> };
    tampered.bookmarks[0].repository.htmlUrl = 'javascript:alert(1)';
    vi.mocked(pickTextFile).mockResolvedValue({ name: 'tampered.json', contents: JSON.stringify(tampered) });
    await user.click(importButton);
    expect(await screen.findByText(/This file is not a valid GitHubNote backup/)).toBeInTheDocument();
    expect(screen.queryByTestId('backup-preview')).toBeNull();
    expect(readWebState().bookmarks['octocat/project-9'].note).toBe('keep me');

    // Cancelling the file picker does nothing at all.
    vi.mocked(pickTextFile).mockResolvedValue(null);
    await user.click(importButton);
    expect(vi.mocked(pickTextFile)).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId('backup-preview')).toBeNull();
    expect(Object.keys(readWebState().bookmarks)).toEqual(['octocat/project-9']);
  });
});

describe('AI provider settings', () => {
  it('offers the offline Mock provider and explains why keys need the desktop app', async () => {
    const user = openSettings('ai');
    const mock = await screen.findByRole('radio', { name: /^Mock Provider/ });
    expect(mock).toHaveAttribute('aria-checked', 'true');
    const group = screen.getByRole('radiogroup', { name: 'AI providers' });
    expect(within(group).getAllByRole('radio')).toHaveLength(5);
    expect(screen.getByTestId('provider-editor')).toHaveTextContent('deterministic analysis from public repository metadata');
    expect(screen.getByText(/cannot store credentials securely/i)).toBeInTheDocument();

    await user.click(within(group).getByRole('radio', { name: /^Claude/ }));
    const key = screen.getByLabelText('API key');
    expect(key).toBeDisabled();
    expect(key).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Delete key' })).toBeNull();
  });

  it('saves provider settings without ever writing a key to local storage', async () => {
    const user = openSettings('ai');
    await screen.findByRole('radio', { name: /^Mock Provider/ });
    const group = screen.getByRole('radiogroup', { name: 'AI providers' });
    // "OpenAI" and not "OpenAI Compatible", which is listed too.
    await user.click(within(group).getByRole('radio', { name: /^OpenAI\b(?! compatible)/i }));
    const model = screen.getByLabelText('Model');
    await user.clear(model);
    await user.type(model, 'gpt-4.1');
    await user.click(screen.getByRole('button', { name: 'Save provider' }));

    expect(await screen.findByText('Provider settings saved')).toBeInTheDocument();
    expect(readWebState().providers.find((provider) => provider.id === 'openai')).toMatchObject({ model: 'gpt-4.1', enabled: true, keyConfigured: false, keyMask: null });
    expect(localStorage.getItem(WEB_STATE_KEY) ?? '').not.toMatch(/sk-|apiKey|api_key/);
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeDisabled();
  });
});

describe('privacy and about', () => {
  it('states the real version and what does and does not leave the device', async () => {
    openSettings('about');
    expect(await screen.findByText(`Version ${__APP_VERSION__} · Discover · Explore · Collect · Build`)).toBeInTheDocument();
    expect(screen.getByText(/no cloud sync and no telemetry/)).toBeInTheDocument();
    expect(screen.getByText(/never executes commands from a README or from an AI model/)).toBeInTheDocument();
    expect(screen.getByText(/Windows x64 · Tauri 2 · React · Rust · SQLite/)).toBeInTheDocument();
  });

  it('moves between sections from the side navigation', async () => {
    const user = openSettings('appearance');
    await screen.findByRole('heading', { name: 'Appearance & interests' });
    await user.click(screen.getByRole('button', { name: /Backup & restore/ }));
    expect(await screen.findByTestId('export-backup')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Privacy & about/ }));
    expect(await screen.findByText(`Version ${__APP_VERSION__} · Discover · Explore · Collect · Build`)).toBeInTheDocument();
  });
});
