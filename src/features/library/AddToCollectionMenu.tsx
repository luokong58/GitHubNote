import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, FolderPlus, Plus } from 'lucide-react';
import { backend } from '@/services/backend';
import { userFacingError } from '@/services/errors';
import type { Repository } from '@/types';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { toast } from '@/components/ui/toast';

/**
 * "Add to collection" for any repository. Adding to a collection also favorites
 * the repository (a collection is a view over favorites); removing it from a
 * collection leaves the favorite in place.
 */
export function AddToCollectionMenu({ repository, compact = false }: { repository: Repository; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const queryClient = useQueryClient();
  const collections = useQuery({ queryKey: ['collections'], queryFn: () => backend.listCollections() });
  const memberships = useQuery({ queryKey: ['memberships', repository.id], queryFn: () => backend.listMemberships(repository.id) });
  const memberOf = useMemo(() => new Set((memberships.data ?? []).map((item) => item.collectionId)), [memberships.data]);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['collections'] }),
      queryClient.invalidateQueries({ queryKey: ['memberships'] }),
      queryClient.invalidateQueries({ queryKey: ['collection-items'] }),
      queryClient.invalidateQueries({ queryKey: ['bookmarks'] }),
    ]);
  };

  const toggle = useMutation({
    mutationFn: (collectionId: number) => memberOf.has(collectionId)
      ? backend.removeFromCollection(collectionId, repository.id)
      : backend.addToCollection(collectionId, repository),
    onSuccess: (_result, collectionId) => {
      const collection = collections.data?.find((item) => item.id === collectionId);
      toast(memberOf.has(collectionId) ? `Removed from “${collection?.name ?? 'collection'}”` : `Added to “${collection?.name ?? 'collection'}”`, 'success');
      void refresh();
      setOpen(false);
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  const create = useMutation({
    mutationFn: async () => {
      const collection = await backend.createCollection(name, '');
      await backend.addToCollection(collection.id, repository);
    },
    onSuccess: () => {
      toast(`Collection created and ${repository.name} added`, 'success');
      setName('');
      setCreating(false);
      setOpen(false);
      void refresh();
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  return (
    <>
      <DropdownMenu.Root open={open} onOpenChange={setOpen}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className="card-icon-button"
            aria-label={`Organize ${repository.fullName} in a collection`}
            title="Add to collection"
            data-testid="collection-menu-trigger"
          >
            <FolderPlus className="size-4" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="popover-content w-72" align="end" sideOffset={8} onClick={(event) => event.stopPropagation()}>
            <DropdownMenu.Label className="px-2.5 py-1.5 text-xs font-medium text-fg-3">
              {compact ? 'Collections' : 'Organize in a collection'}
            </DropdownMenu.Label>
            <DropdownMenu.Separator className="menu-separator" />
            {collections.data?.map((collection) => (
              <DropdownMenu.Item key={collection.id} className="menu-item" onSelect={() => toggle.mutate(collection.id)}>
                <span className={`grid size-4 shrink-0 place-items-center ${memberOf.has(collection.id) ? 'text-accent' : 'text-transparent'}`}>
                  <Check className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate">{collection.name}</span>
                <span className="text-xs text-fg-3">{collection.itemCount}</span>
              </DropdownMenu.Item>
            ))}
            {collections.data && collections.data.length > 0 && <DropdownMenu.Separator className="menu-separator" />}
            <DropdownMenu.Item className="menu-item" onSelect={() => setCreating(true)}>
              <Plus className="size-4 text-fg-3" />
              New collection…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {creating && (
        <NewCollectionDialog
          repositoryName={repository.name}
          name={name}
          busy={create.isPending}
          onNameChange={setName}
          onClose={() => setCreating(false)}
          onSubmit={() => create.mutate()}
        />
      )}
    </>
  );
}

export function NewCollectionDialog({ repositoryName, name, busy, onNameChange, onClose, onSubmit }: {
  repositoryName?: string;
  name: string;
  busy: boolean;
  onNameChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <Modal open onOpenChange={(value) => { if (!value) onClose(); }} title="New collection" description={repositoryName ? `Create a collection and add ${repositoryName} to it.` : 'Group favorite projects by theme, goal or learning path.'}>
      <form onSubmit={(event) => { event.preventDefault(); if (name.trim()) onSubmit(); }} className="space-y-4">
        <label className="field">
          <span className="field-label">Name</span>
          <input className="input" autoFocus value={name} onChange={(event) => onNameChange(event.target.value)} maxLength={80} placeholder="e.g. Local-first inspiration" />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!name.trim()} loading={busy}>
            {repositoryName ? 'Create & add' : 'Create collection'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
