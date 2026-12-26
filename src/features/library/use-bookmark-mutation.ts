import { useMutation, useQueryClient } from '@tanstack/react-query';
import { backend } from '@/services/backend';
import { userFacingError } from '@/services/errors';
import { confirm } from '@/components/ui/confirm';
import { toast } from '@/components/ui/toast';
import type { Bookmark, Repository } from '@/types';

export type RemoveOutcome = 'removed' | 'cancelled';

/**
 * Removes a favorite. A favorite that carries a note takes the reader's own
 * words with it, so that case always asks first; a plain favorite goes at once.
 */
export async function removeFavorite(bookmark: Bookmark): Promise<RemoveOutcome> {
  const note = bookmark.note.trim();
  if (note) {
    // A glimpse of the note helps the reader recognise what exactly would be lost.
    const glimpse = `${note.slice(0, 80)}${note.length > 80 ? '…' : ''}`;
    const confirmed = await confirm({
      title: 'Remove this favorite?',
      description: `Your note on ${bookmark.repository.fullName} (“${glimpse}”) is deleted together with the favorite, and this cannot be undone. To keep the project saved, clear the note instead.`,
      confirmLabel: 'Remove favorite',
      cancelLabel: 'Keep favorite',
    });
    if (!confirmed) return 'cancelled';
  }
  await backend.toggleBookmark(bookmark.repository, bookmark.updatedAt);
  return 'removed';
}

const sameRepository = (bookmark: Bookmark, repository: Repository) =>
  bookmark.repository.id === repository.id;

/** Bookmark toggle shared by feed cards and the detail panel header. */
export function useBookmarkMutation(repository: Repository) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<'saved' | RemoveOutcome> => {
      const bookmarks = await queryClient.ensureQueryData({ queryKey: ['bookmarks'], queryFn: () => backend.listBookmarks() });
      const existing = bookmarks.find((bookmark) => sameRepository(bookmark, repository));
      if (!existing) {
        await backend.toggleBookmark(repository, null);
        return 'saved';
      }
      return removeFavorite(existing);
    },
    onSuccess: (outcome) => {
      if (outcome === 'cancelled') return;
      toast(outcome === 'saved' ? `Saved ${repository.fullName} to favorites` : `Removed ${repository.fullName} from favorites`, 'success');
      for (const key of ['bookmarks', 'memberships', 'collections', 'collection-items']) void queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });
}
