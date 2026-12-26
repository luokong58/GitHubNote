import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CollectionsPage } from './CollectionsPage';
import { ToastViewport } from '@/components/ui/toast';
import { bookmarkFixture, collectionFixture, readWebState, renderWithProviders, seedWebState } from '@/test/render';
import { repositoryFixture } from '@/test/fixtures';

const projects = [repositoryFixture(1), repositoryFixture(2), repositoryFixture(3)];

function seedLibrary() {
  const reading = collectionFixture(1, 'Reading list', [projects[1], projects[0]], 'Things to study');
  const archive = collectionFixture(2, 'Archive');
  seedWebState({
    bookmarks: {
      'octocat/project-1': bookmarkFixture(projects[0], 'keep my note'),
      'octocat/project-2': bookmarkFixture(projects[1]),
      'octocat/project-3': bookmarkFixture(projects[2]),
    },
    collections: [reading.collection, archive.collection],
    items: [...reading.items, ...archive.items],
  });
}

function renderPage() {
  const user = userEvent.setup();
  renderWithProviders(<><CollectionsPage /><ToastViewport /></>);
  return user;
}

const rows = () => [...document.querySelectorAll('[data-collection-item]')].map((element) => element.getAttribute('data-collection-item'));

async function openReadingList(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText('Reading list');
  await user.click(screen.getByRole('button', { name: 'Open collection Reading list' }));
  return screen.findByTestId('collection-detail');
}

describe('collections', () => {
  it('creates a collection and opens it straight away', async () => {
    const user = renderPage();
    expect(await screen.findByText('Create your first collection')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'New collection' })[0]);
    let dialog = await screen.findByRole('dialog', { name: 'Create a collection' });
    expect(within(dialog).getByRole('button', { name: 'Create collection' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Name'), '  AI tools to evaluate  ');
    await user.type(within(dialog).getByLabelText('Description'), 'For the agent side project');
    await user.click(within(dialog).getByRole('button', { name: 'Create collection' }));

    expect(await screen.findByTestId('collection-detail')).toHaveTextContent('AI tools to evaluate');
    expect(await screen.findByText('This collection is empty')).toBeInTheDocument();
    expect(readWebState().collections).toEqual([expect.objectContaining({ name: 'AI tools to evaluate', description: 'For the agent side project' })]);
    expect(Object.keys(readWebState().bookmarks)).toEqual([]);
  });

  it('shows every collection with its project count', async () => {
    seedLibrary();
    renderPage();
    expect(await screen.findByText('Reading list')).toBeInTheDocument();
    expect(document.querySelector('[data-collection="Reading list"]')).toHaveTextContent('2 projects');
    expect(document.querySelector('[data-collection="Archive"]')).toHaveTextContent('0 projects');
  });

  it('reorders, moves and removes projects without touching the favorites underneath', async () => {
    seedLibrary();
    const user = renderPage();
    const detail = await openReadingList(user);
    await waitFor(() => expect(rows()).toEqual(['octocat/project-2', 'octocat/project-1']));
    expect(within(detail).getByRole('button', { name: 'Move octocat/project-2 up' })).toBeDisabled();
    expect(within(detail).getByRole('button', { name: 'Move octocat/project-1 down' })).toBeDisabled();

    // Reordering is saved, not just displayed.
    await user.click(within(detail).getByRole('button', { name: 'Move octocat/project-2 down' }));
    await waitFor(() => expect(rows()).toEqual(['octocat/project-1', 'octocat/project-2']));
    const storedOrder = () => readWebState().items.filter((item) => item.collectionId === 1).sort((a, b) => a.position - b.position).map((item) => item.repositoryId);
    await waitFor(() => expect(storedOrder()).toEqual([1, 2]));

    // Moving to another collection relocates the membership only.
    await user.selectOptions(within(detail).getByRole('combobox', { name: 'Move project-1 to another collection' }), '2');
    await waitFor(() => expect(rows()).toEqual(['octocat/project-2']));
    await waitFor(() => expect(readWebState().items.filter((item) => item.collectionId === 2).map((item) => item.repositoryId)).toEqual([1]));
    expect(Object.keys(readWebState().bookmarks).sort()).toEqual(['octocat/project-1', 'octocat/project-2', 'octocat/project-3']);

    // Removing from a collection keeps the favorite and its note.
    await user.click(within(detail).getByRole('button', { name: 'Remove project-2 from this collection' }));
    await waitFor(() => expect(rows()).toEqual([]));
    expect(readWebState().bookmarks['octocat/project-2']).toBeDefined();
    expect(readWebState().bookmarks['octocat/project-1'].note).toBe('keep my note');
  });

  it('renames a collection', async () => {
    seedLibrary();
    const user = renderPage();
    await screen.findByText('Reading list');
    await user.click(screen.getByRole('button', { name: 'Edit Reading list' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit collection' });
    const name = within(dialog).getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Weekend reading');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(readWebState().collections.map((collection) => collection.name)).toEqual(['Weekend reading', 'Archive']));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('deletes only the grouping, and only after asking', async () => {
    seedLibrary();
    const user = renderPage();
    await screen.findByText('Reading list');

    await user.click(screen.getByRole('button', { name: 'Delete Reading list' }));
    let dialog = await screen.findByRole('dialog', { name: 'Delete this collection?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(readWebState().collections).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Delete Reading list' }));
    dialog = await screen.findByRole('dialog', { name: 'Delete this collection?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete collection' }));
    await waitFor(() => expect(readWebState().collections.map((collection) => collection.name)).toEqual(['Archive']));
    expect(readWebState().items.filter((item) => item.collectionId === 1)).toEqual([]);
    // The projects, and the note on one of them, are untouched.
    expect(Object.keys(readWebState().bookmarks).sort()).toEqual(['octocat/project-1', 'octocat/project-2', 'octocat/project-3']);
    expect(readWebState().bookmarks['octocat/project-1'].note).toBe('keep my note');
  });
});
