import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FavoritesPage } from './FavoritesPage';
import { backend } from '@/services/backend';
import { ConfirmHost } from '@/components/ui/confirm';
import { ToastViewport } from '@/components/ui/toast';
import { useAppStore } from '@/stores/app-store';
import { bookmarkFixture, readWebState, renderWithProviders, seedWebState } from '@/test/render';
import { repositoryFixture } from '@/test/fixtures';

const projects = [
  repositoryFixture(1),
  repositoryFixture(2, { stars: 5_000, description: 'A very popular toolkit' }),
];

const saved = () => [...document.querySelectorAll('[data-favorite]')].map((element) => element.getAttribute('data-favorite'));

function renderPage() {
  const user = userEvent.setup();
  renderWithProviders(<><FavoritesPage /><ConfirmHost /><ToastViewport /></>);
  return user;
}

function seedThree() {
  seedWebState({
    bookmarks: {
      'octocat/project-1': bookmarkFixture(projects[0], 'great for offline sync', 'learning', '2026-01-02T03:04:05.000Z'),
      'octocat/project-2': bookmarkFixture(projects[1], '', 'completed', '2026-01-04T03:04:05.000Z'),
      'other/tiny': bookmarkFixture(repositoryFixture(3, { owner: 'other', name: 'tiny', fullName: 'other/tiny', htmlUrl: 'https://github.com/other/tiny', description: '' }), '', 'to_learn', '2026-01-03T03:04:05.000Z'),
    },
  });
}

describe('favorites', () => {
  it('invites the reader to save projects when the library is empty', async () => {
    renderPage();
    expect(await screen.findByText('Your library is ready for ideas')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^all/i })).toHaveTextContent('0');
    expect(saved()).toEqual([]);
  });

  it('lists favorites with their notes and learning status, and filters and searches them', async () => {
    seedThree();
    const user = renderPage();
    await screen.findByText('octocat/project-1');
    // Most recently saved first: project-2 (4 Jan), tiny (3 Jan), project-1 (2 Jan).
    expect(saved()).toEqual(['octocat/project-2', 'other/tiny', 'octocat/project-1']);
    expect(document.querySelector('[data-favorite="octocat/project-1"] [data-status]')).toHaveTextContent('Learning');
    expect(screen.getByText(/great for offline sync/)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /^completed/i }));
    expect(saved()).toEqual(['octocat/project-2']);
    await user.click(screen.getByRole('radio', { name: /^all/i }));

    const search = screen.getByRole('textbox', { name: 'Search favorites' });
    await user.type(search, 'tiny');
    await waitFor(() => expect(saved()).toEqual(['other/tiny']));

    // Notes are searched as well as names and descriptions.
    await user.clear(search);
    await user.type(search, 'offline sync');
    await waitFor(() => expect(saved()).toEqual(['octocat/project-1']));

    await user.clear(search);
    await user.type(search, 'does-not-exist-anywhere');
    expect(await screen.findByText('No favorites match these filters')).toBeInTheDocument();
  });

  it('sorts by stars on request, most recently saved otherwise', async () => {
    seedThree();
    const user = renderPage();
    await screen.findByText('octocat/project-1');
    // project-2 was saved most recently; project-1 is the starred one.
    expect(saved()).toEqual(['octocat/project-2', 'other/tiny', 'octocat/project-1']);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort favorites' }), 'stars');
    await waitFor(() => expect(saved()[0]).toBe('other/tiny'));
    expect(saved()).toEqual(['other/tiny', 'octocat/project-1', 'octocat/project-2']);
  });

  it('edits notes and learning status in place', async () => {
    seedThree();
    const user = renderPage();
    await screen.findByText('octocat/project-1');
    await user.click(screen.getByRole('button', { name: /Edit notes for project-1/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Notes · project-1' });
    const notes = within(dialog).getByLabelText('Private notes');
    expect(notes).toHaveValue('great for offline sync');
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeDisabled();

    await user.clear(notes);
    await user.type(notes, 'Revisit after the 2.0 release');
    await user.selectOptions(within(dialog).getByLabelText('Learning status'), 'completed');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(readWebState().bookmarks['octocat/project-1']).toMatchObject({ note: 'Revisit after the 2.0 release', status: 'completed' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.querySelector('[data-favorite="octocat/project-1"] [data-status]')).toHaveTextContent('Completed');
  });

  it('removes a plain favorite at once, but asks before deleting one that carries a note', async () => {
    seedThree();
    const user = renderPage();
    await screen.findByText('octocat/project-1');

    await user.click(screen.getByRole('button', { name: 'Remove project-2 from favorites' }));
    await waitFor(() => expect(readWebState().bookmarks['octocat/project-2']).toBeUndefined());
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Remove project-1 from favorites' }));
    let dialog = await screen.findByRole('dialog', { name: 'Remove this favorite?' });
    expect(dialog).toHaveTextContent('octocat/project-1');
    await user.click(within(dialog).getByRole('button', { name: 'Keep favorite' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(readWebState().bookmarks['octocat/project-1'].note).toBe('great for offline sync');

    await user.click(screen.getByRole('button', { name: 'Remove project-1 from favorites' }));
    dialog = await screen.findByRole('dialog', { name: 'Remove this favorite?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove favorite' }));
    await waitFor(() => expect(readWebState().bookmarks['octocat/project-1']).toBeUndefined());
    expect(Object.keys(readWebState().bookmarks).sort()).toEqual(['other/tiny']);
  });

  it('opens the project panel from a row', async () => {
    seedThree();
    const user = renderPage();
    await screen.findByText('octocat/project-1');
    await user.click(screen.getByRole('button', { name: 'Open octocat/project-1' }));
    expect(useAppStore.getState().selectedRepository?.fullName).toBe('octocat/project-1');
  });

  it('shows a retry when the library cannot be read, instead of looking empty', async () => {
    seedThree();
    vi.spyOn(backend, 'listBookmarks').mockRejectedValueOnce(new Error('database is locked'));
    const user = renderPage();
    expect(await screen.findByText('Could not open your library')).toBeInTheDocument();
    expect(screen.getByText('database is locked')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('octocat/project-1')).toBeInTheDocument();
  });
});
