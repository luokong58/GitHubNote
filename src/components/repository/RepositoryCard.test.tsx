import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RepositoryCard } from './RepositoryCard';
import { WebBackend } from '@/services/web-backend';
import { ConfirmHost } from '@/components/ui/confirm';
import { useAppStore } from '@/stores/app-store';
import { bookmarkFixture, readWebState, renderWithProviders, seedWebState } from '@/test/render';
import { repositoryFixture } from '@/test/fixtures';

describe('repository cards', () => {
  it('opens real repository details and toggles a persistent favorite', async () => {
    const repository = repositoryFixture();
    renderWithProviders(<RepositoryCard repository={repository} />);
    const save = screen.getByRole('button', { name: 'Save octocat/project-1 to favorites' });
    expect(save).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(save);
    await waitFor(async () => expect(await new WebBackend().listBookmarks()).toEqual([expect.objectContaining({ repository: expect.objectContaining({ id: repository.id }) })]));

    await userEvent.click(screen.getByRole('heading', { name: repository.name }));
    expect(useAppStore.getState().selectedRepository?.fullName).toBe(repository.fullName);
  });

  it('reflects the saved state in its accessible name and marks the card', () => {
    renderWithProviders(<RepositoryCard repository={repositoryFixture()} bookmarked />);
    expect(screen.getByRole('button', { name: 'Remove octocat/project-1 from favorites' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('[data-repository="octocat/project-1"]')).toHaveAttribute('data-bookmarked', 'true');
  });

  it('opens with the keyboard while card actions never trigger the detail view', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RepositoryCard repository={repositoryFixture()} />);
    screen.getByRole('button', { name: 'Open octocat/project-1' }).focus();
    await user.keyboard('{Enter}');
    expect(useAppStore.getState().selectedRepository?.fullName).toBe('octocat/project-1');

    useAppStore.setState({ selectedRepository: null });
    await user.click(screen.getByRole('button', { name: /Organize octocat\/project-1 in a collection/ }));
    expect(useAppStore.getState().selectedRepository).toBeNull();
    await user.keyboard('{Enter}');
    expect(useAppStore.getState().selectedRepository).toBeNull();
  });

  it('shows a fallback for missing descriptions and only the two strongest reasons', () => {
    renderWithProviders(
      <RepositoryCard
        repository={repositoryFixture(1, { description: '   ' })}
        reasons={['Matches your interest: rust', 'Pushed within the last month', '12,346 stars']}
      />,
    );
    expect(screen.getByText('No description provided.')).toBeInTheDocument();
    const reasons = screen.getByTestId('recommendation-reasons');
    expect(reasons).toHaveTextContent('Matches your interest: rust');
    expect(reasons).toHaveTextContent('Pushed within the last month');
    expect(reasons).not.toHaveTextContent('12,346 stars');
  });

  it('presents stars and topics exactly as GitHub reports them', () => {
    renderWithProviders(<RepositoryCard repository={repositoryFixture(1, { stars: 12_346, forks: 456, topics: ['react', 'cli', 'typescript', 'tool', 'extra'] })} />);
    expect(screen.getByTitle('12,346 stars')).toBeInTheDocument();
    expect(screen.getByTitle('456 forks')).toBeInTheDocument();
    expect(screen.getByText('#react')).toBeInTheDocument();
    expect(screen.getByText('#tool')).toBeInTheDocument();
    expect(screen.queryByText('#extra')).toBeNull();
    expect(screen.getByText('+1')).toBeInTheDocument();
  });

  it('removes a saved project that has no note without asking', async () => {
    const user = userEvent.setup();
    seedWebState({ bookmarks: { 'octocat/project-1': bookmarkFixture(repositoryFixture()) } });
    renderWithProviders(<><RepositoryCard repository={repositoryFixture()} bookmarked /><ConfirmHost /></>);
    await user.click(screen.getByRole('button', { name: 'Remove octocat/project-1 from favorites' }));
    await waitFor(() => expect(readWebState().bookmarks['octocat/project-1']).toBeUndefined());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks before deleting a saved project that carries a note, and honours "keep"', async () => {
    const user = userEvent.setup();
    seedWebState({ bookmarks: { 'octocat/project-1': bookmarkFixture(repositoryFixture(), 'hard-won notes about the build') } });
    renderWithProviders(<><RepositoryCard repository={repositoryFixture()} bookmarked /><ConfirmHost /></>);
    const remove = screen.getByRole('button', { name: 'Remove octocat/project-1 from favorites' });

    await user.click(remove);
    const dialog = await screen.findByRole('dialog', { name: 'Remove this favorite?' });
    expect(dialog).toHaveTextContent('“hard-won notes about the build”');
    await user.click(within(dialog).getByRole('button', { name: 'Keep favorite' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(readWebState().bookmarks['octocat/project-1'].note).toBe('hard-won notes about the build');

    await user.click(remove);
    const confirming = await screen.findByRole('dialog', { name: 'Remove this favorite?' });
    await user.click(within(confirming).getByRole('button', { name: 'Remove favorite' }));
    await waitFor(() => expect(readWebState().bookmarks['octocat/project-1']).toBeUndefined());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
