import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Reorder, useDragControls } from 'motion/react';
import { ArrowDown, ArrowLeft, ArrowUp, FolderHeart, FolderOpen, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import { backend } from '@/services/backend';
import { userFacingError } from '@/services/errors';
import { useAppStore } from '@/stores/app-store';
import { compactNumber, fullDate, languageColor } from '@/lib/utils';
import type { Bookmark as BookmarkType, Collection } from '@/types';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { StatePanel } from '@/components/ui/state-panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Modal } from '@/components/ui/modal';
import { Avatar } from '@/components/ui/avatar';
import { toast } from '@/components/ui/toast';

export function CollectionsPage() {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editor, setEditor] = useState<'new' | Collection | null>(null);
  const [deleting, setDeleting] = useState<Collection | null>(null);
  const queryClient = useQueryClient();
  const collections = useQuery({ queryKey: ['collections'], queryFn: () => backend.listCollections() });
  const selected = collections.data?.find((collection) => collection.id === selectedId) ?? null;

  // Up to four cover thumbnails per collection card.
  const previews = useQueries({
    queries: (collections.data ?? []).map((collection) => ({
      queryKey: ['collection-items', collection.id],
      queryFn: () => backend.listCollectionItems(collection.id),
      staleTime: 30_000,
    })),
  });
  const previewFor = (id: number) => previews[collections.data?.findIndex((collection) => collection.id === id) ?? -1]?.data ?? [];

  const remove = useMutation({
    mutationFn: (id: number) => backend.deleteCollection(id),
    onSuccess: () => {
      toast('Collection deleted. Your favorites and notes were kept.', 'success');
      setDeleting(null);
      setSelectedId(null);
      for (const key of ['collections', 'memberships', 'collection-items']) void queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  return (
    <div className="mx-auto max-w-[1200px] px-7 pb-10 pt-8">
      {selected ? (
        <CollectionDetail key={selected.id} collection={selected} onBack={() => setSelectedId(null)} onEdit={() => setEditor(selected)} />
      ) : (
        <>
          <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="eyebrow flex items-center gap-2 text-accent"><FolderHeart className="size-4" />Curated by you</div>
              <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-[-.035em]">Collections with intention.</h1>
              <p className="mt-1.5 text-sm text-fg-2">Group favorite projects by idea, learning path or your next build.</p>
            </div>
            <Button variant="primary" onClick={() => setEditor('new')}><Plus className="size-4" />New collection</Button>
          </div>

          {collections.isLoading && (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading collections">
              {Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-52 rounded-2xl" />)}
            </div>
          )}
          {collections.isError && (
            <StatePanel type="error" title="Could not load collections" description={userFacingError(collections.error)} actionLabel="Retry" onAction={() => void collections.refetch()} />
          )}
          {collections.isSuccess && collections.data.length === 0 && (
            <StatePanel title="Create your first collection" description="Collections organize favorites without changing the saved projects themselves." actionLabel="New collection" onAction={() => setEditor('new')} />
          )}

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="collections-grid">
            {collections.data?.map((collection) => (
              <article key={collection.id} className="group flex flex-col rounded-2xl border border-line bg-surface p-5 transition hover:-translate-y-0.5 hover:border-line-strong" data-collection={collection.name}>
                <button className="flex-1 text-left" onClick={() => setSelectedId(collection.id)} aria-label={`Open collection ${collection.name}`}>
                  <div className="mb-8 flex items-start justify-between gap-3">
                    <div className="flex -space-x-2">
                      {previewFor(collection.id).slice(0, 4).map((item) => (
                        <Avatar key={item.repository.id} src={item.repository.ownerAvatarUrl} name={item.repository.owner} className="size-9 rounded-lg border-2 border-surface" />
                      ))}
                      {previewFor(collection.id).length === 0 && (
                        <div className="grid size-9 place-items-center rounded-lg border border-line bg-fill text-fg-3"><FolderOpen className="size-4" /></div>
                      )}
                    </div>
                    <span className="rounded-full bg-fill px-2.5 py-1 text-xs text-fg-2">{collection.itemCount} project{collection.itemCount === 1 ? '' : 's'}</span>
                  </div>
                  <h2 className="text-base font-semibold tracking-tight">{collection.name}</h2>
                  <p className="mt-2 line-clamp-2 min-h-10 text-[13px] leading-5 text-fg-2">{collection.description || 'A personal collection of open-source discoveries.'}</p>
                  <div className="mt-5 text-xs text-fg-3">Updated {fullDate(collection.updatedAt)}</div>
                </button>
                <div className="mt-4 flex justify-end gap-1 border-t border-line pt-3 opacity-70 transition group-hover:opacity-100">
                  <Button variant="ghost" size="sm" onClick={() => setEditor(collection)} aria-label={`Edit ${collection.name}`}><Pencil className="size-3.5" />Edit</Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleting(collection)} aria-label={`Delete ${collection.name}`}><Trash2 className="size-3.5 text-danger" />Delete</Button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {editor && (
        <CollectionEditor
          collection={editor === 'new' ? null : editor}
          onClose={() => setEditor(null)}
          onSaved={(collection) => { setEditor(null); if (editor === 'new') setSelectedId(collection.id); }}
        />
      )}
      <Modal
        open={Boolean(deleting)}
        onOpenChange={(open) => { if (!open) setDeleting(null); }}
        title="Delete this collection?"
        description="Only the collection and its ordering are removed. The projects stay in your favorites with their notes."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}><Trash2 className="size-4" />Delete collection</Button>
        </div>
      </Modal>
    </div>
  );
}

function CollectionEditor({ collection, onClose, onSaved }: { collection: Collection | null; onClose: () => void; onSaved: (collection: Collection) => void }) {
  const [name, setName] = useState(collection?.name ?? '');
  const [description, setDescription] = useState(collection?.description ?? '');
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: async () => {
      if (collection) {
        await backend.updateCollection(collection.id, name, description);
        return { ...collection, name: name.trim(), description };
      }
      return backend.createCollection(name, description);
    },
    onSuccess: async (result) => {
      toast(collection ? 'Collection updated' : 'Collection created', 'success');
      await queryClient.invalidateQueries({ queryKey: ['collections'] });
      onSaved(result);
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) save.mutate();
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title={collection ? 'Edit collection' : 'Create a collection'}>
      <form className="space-y-4" onSubmit={submit}>
        <label className="field">
          <span className="field-label">Name</span>
          <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="e.g. AI tools to explore" />
        </label>
        <label className="field">
          <span className="field-label">Description</span>
          <Textarea className="min-h-24" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} placeholder="What belongs in this collection?" />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!name.trim()} loading={save.isPending}>{collection ? 'Save changes' : 'Create collection'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function CollectionDetail({ collection, onBack, onEdit }: { collection: Collection; onBack: () => void; onEdit: () => void }) {
  const queryClient = useQueryClient();
  const openRepository = useAppStore((state) => state.openRepository);
  const items = useQuery({ queryKey: ['collection-items', collection.id], queryFn: () => backend.listCollectionItems(collection.id) });
  const allCollections = useQuery({ queryKey: ['collections'], queryFn: () => backend.listCollections() });

  // Optimistic order while dragging; reset to the stored order whenever fresh data arrives.
  const [localOrder, setLocalOrder] = useState<BookmarkType[] | null>(null);
  useEffect(() => { setLocalOrder(null); }, [items.data]);
  const ordered = localOrder ?? items.data ?? [];

  const refresh = async () => {
    for (const key of ['collection-items', 'collections']) await queryClient.invalidateQueries({ queryKey: [key] });
  };
  const reorder = useMutation({
    mutationFn: (ids: number[]) => backend.reorderCollection(collection.id, ids),
    onSuccess: refresh,
    onError: (error) => { setLocalOrder(null); toast(userFacingError(error), 'error'); },
  });
  const remove = useMutation({ mutationFn: (repositoryId: number) => backend.removeFromCollection(collection.id, repositoryId), onSuccess: refresh, onError: (error) => toast(userFacingError(error), 'error') });
  const move = useMutation({
    mutationFn: ({ repositoryId, toId }: { repositoryId: number; toId: number }) => backend.moveToCollection(repositoryId, collection.id, toId),
    onSuccess: () => { toast('Project moved', 'success'); void refresh(); },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  const commitOrder = (next: BookmarkType[]) => {
    setLocalOrder(next);
    reorder.mutate(next.map((item) => item.repository.id));
  };
  const shift = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= ordered.length) return;
    const next = [...ordered];
    [next[index], next[target]] = [next[target], next[index]];
    commitOrder(next);
  };

  return (
    <div data-testid="collection-detail">
      <div className="mb-7">
        <Button variant="ghost" size="sm" className="mb-4 -ml-3" onClick={onBack}><ArrowLeft className="size-4" />All collections</Button>
        <div className="flex flex-wrap items-center gap-4">
          <div className="grid size-12 place-items-center rounded-xl bg-accent-soft text-accent"><FolderOpen className="size-5" /></div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[26px] font-semibold tracking-tight">{collection.name}</h1>
            <p className="mt-1 text-[13px] text-fg-2">{collection.description || 'No description'} · {items.data?.length ?? 0} projects</p>
          </div>
          <Button variant="outline" onClick={onEdit}><Pencil className="size-4" />Edit</Button>
        </div>
      </div>

      {items.isLoading && <Skeleton className="h-52 w-full rounded-2xl" />}
      {items.isError && <StatePanel type="error" title="Could not open this collection" description={userFacingError(items.error)} actionLabel="Retry" onAction={() => void items.refetch()} />}
      {items.data && items.data.length === 0 && (
        <StatePanel title="This collection is empty" description="Open any project and choose “Add to collection”, or use the folder button on a card." />
      )}

      <Reorder.Group axis="y" values={ordered} onReorder={commitOrder} className="space-y-2" data-testid="collection-items">
        {ordered.map((item, index) => (
          <CollectionRow
            key={item.repository.id}
            item={item}
            index={index}
            total={ordered.length}
            targets={(allCollections.data ?? []).filter((entry) => entry.id !== collection.id)}
            onOpen={() => openRepository(item.repository)}
            onShift={(direction) => shift(index, direction)}
            onRemove={() => remove.mutate(item.repository.id)}
            onMove={(toId) => move.mutate({ repositoryId: item.repository.id, toId })}
          />
        ))}
      </Reorder.Group>
    </div>
  );
}

function CollectionRow({ item, index, total, targets, onOpen, onShift, onRemove, onMove }: {
  item: BookmarkType;
  index: number;
  total: number;
  targets: Collection[];
  onOpen: () => void;
  onShift: (direction: -1 | 1) => void;
  onRemove: () => void;
  onMove: (toId: number) => void;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={item}
      dragListener={false}
      dragControls={controls}
      className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3"
      data-collection-item={item.repository.fullName}
    >
      <button
        className="grid size-7 shrink-0 cursor-grab place-items-center rounded-md text-fg-4 hover:bg-fill hover:text-foreground active:cursor-grabbing"
        onPointerDown={(event) => controls.start(event)}
        aria-label={`Drag to reorder ${item.repository.fullName}`}
        title="Drag to reorder"
      >
        <GripVertical className="size-4" />
      </button>
      <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={onOpen} aria-label={`Open ${item.repository.fullName}`}>
        <Avatar src={item.repository.ownerAvatarUrl} name={item.repository.owner} className="size-10 shrink-0 rounded-lg border border-line" />
        <div className="min-w-0">
          <h2 className="truncate text-[13px] font-semibold">{item.repository.fullName}</h2>
          <p className="mt-0.5 line-clamp-1 text-xs text-fg-2">{item.repository.description || 'No description'}</p>
          <div className="mt-1 flex items-center gap-3 text-[11px] text-fg-3">
            {item.repository.language && <span className="flex items-center gap-1"><span className="size-1.5 rounded-full" style={{ background: languageColor(item.repository.language) }} />{item.repository.language}</span>}
            <span>{compactNumber(item.repository.stars)} ★</span>
            {item.note && <span className="italic">“{item.note.slice(0, 40)}{item.note.length > 40 ? '…' : ''}”</span>}
          </div>
        </div>
      </button>
      <div className="flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="icon" disabled={index === 0} onClick={() => onShift(-1)} aria-label={`Move ${item.repository.fullName} up`} title="Move up"><ArrowUp className="size-4" /></Button>
        <Button variant="ghost" size="icon" disabled={index === total - 1} onClick={() => onShift(1)} aria-label={`Move ${item.repository.fullName} down`} title="Move down"><ArrowDown className="size-4" /></Button>
        <Select className="w-36" value="" onChange={(event) => event.target.value && onMove(Number(event.target.value))} aria-label={`Move ${item.repository.name} to another collection`}>
          <option value="">Move to…</option>
          {targets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </Select>
        <Button variant="ghost" size="icon" onClick={onRemove} aria-label={`Remove ${item.repository.name} from this collection`} title="Remove from collection"><Trash2 className="size-4 text-danger" /></Button>
      </div>
    </Reorder.Item>
  );
}
