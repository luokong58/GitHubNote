import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import App from './App';
import { useAppStore } from '@/stores/app-store';
import { bookmarkFixture, readWebState, renderWithProviders, seedWebState } from '@/test/render';
import { repositoryFixture } from '@/test/fixtures';

// One page is replaced by a component that crashes on render, as a regression in a real page would.
vi.mock('@/features/history/HistoryPage', () => ({
  HistoryPage: () => { throw new Error('simulated page crash'); },
}));

describe('the last line of defence', () => {
  it('shows a recoverable error screen instead of a blank window, and clears nothing', async () => {
    // The boundary reports the crash to the console; that output is expected here.
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {});
    seedWebState({ bookmarks: { 'octocat/project-1': bookmarkFixture(repositoryFixture(), 'still here') } });
    useAppStore.setState({ page: 'history' });
    renderWithProviders(<App />);

    expect(await screen.findByText('Something went wrong in the interface')).toBeInTheDocument();
    expect(screen.getByText(/Your favorites, notes and collections are stored locally and are not affected/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reload GitHubNote/i })).toBeInTheDocument();
    // Recovery is a reload of the interface; the library is exactly as it was.
    expect(readWebState().bookmarks['octocat/project-1'].note).toBe('still here');
    expect(reported).toHaveBeenCalledWith('GitHubNote interface error', expect.any(Error), expect.anything());
  });
});
