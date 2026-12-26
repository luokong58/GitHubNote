import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HistoryPage } from './HistoryPage';
import { ToastViewport } from '@/components/ui/toast';
import { useAppStore } from '@/stores/app-store';
import { bookmarkFixture, readWebState, renderWithProviders, seedWebState } from '@/test/render';
import { repositoryFixture } from '@/test/fixtures';

const entries = () => [...document.querySelectorAll('[data-history-item]')].map((element) => element.getAttribute('data-history-item'));

function seedHistory() {
  seedWebState({
    bookmarks: { 'octocat/project-1': bookmarkFixture(repositoryFixture(1), 'a note that must survive') },
    history: [
      { repository: repositoryFixture(2), viewedAt: '2026-02-03T10:00:00.000Z' },
      { repository: repositoryFixture(1), viewedAt: '2026-02-02T09:30:00.000Z' },
      { repository: repositoryFixture(3), viewedAt: '2026-01-20T08:00:00.000Z' },
    ],
  });
}

function renderPage() {
  const user = userEvent.setup();
  renderWithProviders(<><HistoryPage /><ToastViewport /></>);
  return user;
}

describe('browsing history', () => {
  it('is empty at first and offers nothing to clear', async () => {
    renderPage();
    expect(await screen.findByText('No browsing history yet')).toBeInTheDocument();
    expect(screen.queryByTestId('clear-history')).toBeNull();
  });

  it('lists opened projects newest first and reopens them', async () => {
    seedHistory();
    const user = renderPage();
    await screen.findByText('octocat/project-2');
    expect(entries()).toEqual(['octocat/project-2', 'octocat/project-1', 'octocat/project-3']);
    expect(screen.getByText('Projects you opened, newest first. Stored only on this device.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open octocat/project-3 again' }));
    expect(useAppStore.getState().selectedRepository?.fullName).toBe('octocat/project-3');
    useAppStore.setState({ selectedRepository: null });
    await user.click(screen.getAllByRole('button', { name: 'Open again' })[0]);
    expect(useAppStore.getState().selectedRepository?.fullName).toBe('octocat/project-2');
  });

  it('clears the history only, and only after asking', async () => {
    seedHistory();
    const user = renderPage();
    await screen.findByText('octocat/project-2');

    await user.click(screen.getByTestId('clear-history'));
    let dialog = await screen.findByRole('dialog', { name: 'Clear all browsing history?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(readWebState().history).toHaveLength(3);

    await user.click(screen.getByTestId('clear-history'));
    dialog = await screen.findByRole('dialog', { name: 'Clear all browsing history?' });
    await user.click(within(dialog).getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(readWebState().history).toEqual([]));
    expect(await screen.findByText('No browsing history yet')).toBeInTheDocument();
    expect(readWebState().bookmarks['octocat/project-1'].note).toBe('a note that must survive');
  });
});
