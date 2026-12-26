import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { DiscoverPage } from './DiscoverPage';
import { recommendRepositories } from './recommendation';
import { backend } from '@/services/backend';
import { installGitHubMock } from '@/test/github-mock';
import { repositoryDtoFixture, repositoryFixture } from '@/test/fixtures';
import { renderWithProviders, seedWebState } from '@/test/render';

const items = [1, 2, 3, 4].map((id) => repositoryFixture(id));
const cardOrder = () => [...document.querySelectorAll('[data-masonry-item]')].map((element) => element.getAttribute('data-masonry-item'));
const ranked = (viewed: string[]) => recommendRepositories(items, [], new Set(viewed), []).map((entry) => String(entry.repository.id));

describe('the discover feed', () => {
  it("lays out the first screen once, in the order that already counts the reader's history", async () => {
    installGitHubMock({ searchItems: [1, 2, 3, 4].map((id) => repositoryDtoFixture(id)) });
    seedWebState();
    // Project 4 was opened on an earlier day. Counting that moves it down the first screen.
    expect(ranked(['octocat/project-4'])).not.toEqual(ranked([]));

    let release!: () => void;
    const read = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(backend, 'listBookmarks').mockResolvedValue([]);
    vi.spyOn(backend, 'listHistory').mockImplementation(() => read.then(() => [{ repository: items[3], viewedAt: '2026-01-02T03:04:05.000Z' }]));

    renderWithProviders(<DiscoverPage />);
    // GitHub has answered, yet no card is shown: a provisional order would reshuffle a moment later.
    expect(await screen.findByTestId('feed-skeleton', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(cardOrder()).toEqual([]);

    release();
    await waitFor(() => expect(cardOrder()).toHaveLength(4), { timeout: 4000 });
    expect(screen.queryByTestId('feed-skeleton')).toBeNull();
    expect(cardOrder()).toEqual(ranked(['octocat/project-4']));
  });

  it('still shows the feed when the local reads fail', async () => {
    installGitHubMock({ searchItems: [1, 2, 3].map((id) => repositoryDtoFixture(id)) });
    seedWebState();
    vi.spyOn(backend, 'listBookmarks').mockRejectedValue(new Error('database is locked'));
    vi.spyOn(backend, 'listHistory').mockResolvedValue([]);

    renderWithProviders(<DiscoverPage />);
    await waitFor(() => expect(cardOrder()).toHaveLength(3), { timeout: 4000 });
  });
});
