import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Check, ChevronRight, Edit3, Search, Star, Trash2 } from 'lucide-react';
import { backend } from '@/services/backend';
import { userFacingError } from '@/services/errors';
import { useAppStore } from '@/stores/app-store';
import { useDebouncedValue } from '@/lib/use-debounced';
import { cn, compactNumber, fullDate, fullNumber, languageColor } from '@/lib/utils';
import { learningStatuses, learningStatusLabels, type Bookmark as BookmarkType, type LearningStatus } from '@/types';
import { AddToCollectionMenu } from './AddToCollectionMenu';
import { removeFavorite } from './use-bookmark-mutation';
import { Input, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/ui/state-panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Modal } from '@/components/ui/modal';
import { Avatar } from '@/components/ui/avatar';
import { toast } from '@/components/ui/toast';

type StatusFilter = 'all' | LearningStatus;
type Sort = 'recent' | 'stars';

const statusStyles: Record<LearningStatus, string> = {
  to_learn: 'bg-accent-soft text-accent',
  learning: 'bg-warning/15 text-warning',
  completed: 'bg-success/15 text-success',
};

export function FavoritesPage() {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [editing, setEditing] = useState<BookmarkType | null>(null);
  const openRepository = useAppStore((state) => state.openRepository);
  const queryClient = useQueryClient();
  const keyword = useDebouncedValue(search, 250);

  const bookmarks = useQuery({
    queryKey: ['bookmarks', keyword, sort],
    queryFn: () => backend.listBookmarks(keyword, sort),
  });
  const counts = useMemo(() => {
    const tally = { all: 0, to_learn: 0, learning: 0, completed: 0 };
    for (const item of bookmarks.data ?? []) {
      tally.all += 1;
      tally[item.status] += 1;
    }
    return tally;
  }, [bookmarks.data]);
  const items = (bookmarks.data ?? []).filter((item) => status === 'all' || item.status === status);

  const remove = useMutation({
    mutationFn: (bookmark: BookmarkType) => removeFavorite(bookmark),
    onSuccess: (outcome, bookmark) => {
      if (outcome === 'cancelled') return;
      toast(`Removed ${bookmark.repository.fullName} from favorites`, 'success');
      for (const key of ['bookmarks', 'collections', 'memberships', 'collection-items']) void queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  return (
    <div className="mx-auto max-w-[1200px] px-7 pb-10 pt-8">
      <div className="mb-7">
        <div className="eyebrow flex items-center gap-2 text-accent"><Bookmark className="size-4" />Your private library</div>
        <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-[-.035em]">Saved for what comes next.</h1>
        <p className="mt-1.5 text-sm text-fg-2">Projects, learning progress and notes — stored on this device, never uploaded.</p>
      </div>

      <div className="mb-5 grid gap-3 sm:grid-cols-[1fr_190px]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-[13px] size-4 text-fg-3" />
          <Input className="pl-9" placeholder="Search favorites and notes…" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search favorites" />
        </div>
        <Select value={sort} onChange={(event) => setSort(event.target.value as Sort)} aria-label="Sort favorites">
          <option value="recent">Recently saved</option>
          <option value="stars">Most stars</option>
        </Select>
      </div>

      <div className="mb-5 flex flex-wrap gap-1.5" role="group" aria-label="Filter by learning status">
        {(['all', ...learningStatuses] as StatusFilter[]).map((value) => (
          <button
            key={value}
            role="radio"
            aria-checked={status === value}
            className={`channel-tab ${status === value ? 'active' : ''}`}
            onClick={() => setStatus(value)}
          >
            {value === 'all' ? 'All' : learningStatusLabels[value]}
            <span className="count">{counts[value]}</span>
          </button>
        ))}
      </div>

      {bookmarks.isLoading && (
        <div className="space-y-3" aria-busy="true" aria-label="Loading favorites">
          {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-24 rounded-2xl" />)}
        </div>
      )}
      {bookmarks.isError && (
        <StatePanel type="error" title="Could not open your library" description={userFacingError(bookmarks.error)} actionLabel="Retry" onAction={() => void bookmarks.refetch()} />
      )}
      {bookmarks.isSuccess && items.length === 0 && (
        <StatePanel
          // A search that found nothing is not an empty library; say which one the reader is looking at.
          title={bookmarks.data.length || keyword || status !== 'all' ? 'No favorites match these filters' : 'Your library is ready for ideas'}
          description={bookmarks.data.length || keyword || status !== 'all' ? 'Try another search or learning status.' : 'Save projects while discovering, or add notes from any project page.'}
        />
      )}

      <div className="space-y-3" data-testid="favorites-list">
        {items.map((bookmark) => (
          <article key={bookmark.repository.fullName} className="group flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 transition hover:border-line-strong sm:flex-row sm:items-center" data-favorite={bookmark.repository.fullName}>
            <button className="flex min-w-0 flex-1 items-center gap-4 text-left" onClick={() => openRepository(bookmark.repository)} aria-label={`Open ${bookmark.repository.fullName}`}>
              <Avatar src={bookmark.repository.ownerAvatarUrl} name={bookmark.repository.owner} className="size-12 shrink-0 rounded-xl border border-line" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="truncate text-sm font-semibold">{bookmark.repository.fullName}</h2>
                  <ChevronRight className="size-3.5 shrink-0 text-fg-3 opacity-0 transition group-hover:opacity-100" />
                </div>
                {bookmark.repository.description && <p className="mt-1 line-clamp-1 text-[13px] text-fg-2">{bookmark.repository.description}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-fg-3">
                  {bookmark.repository.language && (
                    <span className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: languageColor(bookmark.repository.language) }} />{bookmark.repository.language}</span>
                  )}
                  <span className="flex items-center gap-1"><Star className="size-3" />{compactNumber(bookmark.repository.stars)}</span>
                  <span>Saved {fullDate(bookmark.bookmarkedAt)}</span>
                </div>
              </div>
            </button>
            {bookmark.note && (
              <button className="max-w-[260px] rounded-lg bg-fill px-3 py-2 text-left text-xs italic leading-relaxed text-fg-2 hover:bg-fill-hover" onClick={() => setEditing(bookmark)} title="Edit note">
                “{bookmark.note.length > 90 ? `${bookmark.note.slice(0, 90)}…` : bookmark.note}”
              </button>
            )}
            <div className="flex shrink-0 items-center gap-2">
              <span className={cn('rounded-full px-2.5 py-1 text-xs font-medium', statusStyles[bookmark.status])} data-status={bookmark.status}>
                {learningStatusLabels[bookmark.status]}
              </span>
              <AddToCollectionMenu repository={bookmark.repository} />
              <Button variant="ghost" size="icon" aria-label={`Edit notes for ${bookmark.repository.name}`} onClick={() => setEditing(bookmark)} title="Edit notes and status">
                <Edit3 className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Remove ${bookmark.repository.name} from favorites`} onClick={() => remove.mutate(bookmark)} disabled={remove.isPending} title="Remove from favorites">
                <Trash2 className="size-4 text-danger" />
              </Button>
            </div>
          </article>
        ))}
      </div>

      {editing && <EditNoteModal bookmark={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function EditNoteModal({ bookmark, onClose }: { bookmark: BookmarkType; onClose: () => void }) {
  const [note, setNote] = useState(bookmark.note);
  const [status, setStatus] = useState<LearningStatus>(bookmark.status);
  const queryClient = useQueryClient();
  const dirty = note !== bookmark.note || status !== bookmark.status;

  const save = useMutation({
    mutationFn: () => backend.updateBookmark(bookmark.repository.fullName, note, status),
    onSuccess: async () => {
      toast('Favorite updated', 'success');
      await queryClient.invalidateQueries({ queryKey: ['bookmarks'] });
      onClose();
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title={`Notes · ${bookmark.repository.name}`} description="Your notes stay on this device and are never included in AI requests.">
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (dirty) save.mutate(); }}>
        <label className="field">
          <span className="field-label">Learning status</span>
          <Select value={status} onChange={(event) => setStatus(event.target.value as LearningStatus)}>
            {learningStatuses.map((value) => <option key={value} value={value}>{learningStatusLabels[value]}</option>)}
          </Select>
        </label>
        <label className="field">
          <span className="field-label">Private notes</span>
          <textarea className="input min-h-52 resize-y py-3 leading-relaxed" value={note} onChange={(event) => setNote(event.target.value)} maxLength={50_000} autoFocus aria-label="Private notes" />
          <span className="field-hint tabular">{fullNumber(note.length)} / 50,000</span>
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty}><Check className="size-4" />Save changes</Button>
        </div>
      </form>
    </Modal>
  );
}
