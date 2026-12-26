import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock3, History as HistoryIcon, Trash2 } from 'lucide-react';
import { backend } from '@/services/backend';
import { userFacingError } from '@/services/errors';
import { useAppStore } from '@/stores/app-store';
import { fullDate, relativeTime } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { StatePanel } from '@/components/ui/state-panel';
import { Skeleton } from '@/components/ui/skeleton';
import { Modal } from '@/components/ui/modal';
import { Avatar } from '@/components/ui/avatar';
import { toast } from '@/components/ui/toast';

export function HistoryPage() {
  const [confirming, setConfirming] = useState(false);
  const openRepository = useAppStore((state) => state.openRepository);
  const queryClient = useQueryClient();
  const history = useQuery({ queryKey: ['history'], queryFn: () => backend.listHistory() });

  const clear = useMutation({
    mutationFn: () => backend.clearHistory(),
    onSuccess: () => {
      toast('Browsing history cleared', 'success');
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ['history'] });
    },
    onError: (error) => toast(userFacingError(error), 'error'),
  });

  return (
    <div className="mx-auto max-w-[1000px] px-7 pb-10 pt-8">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow flex items-center gap-2 text-accent"><HistoryIcon className="size-4" />Pick up where you left off</div>
          <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-[-.035em]">Browsing history</h1>
          <p className="mt-1.5 text-sm text-fg-2">Projects you opened, newest first. Stored only on this device.</p>
        </div>
        {Boolean(history.data?.length) && (
          <Button variant="outline" onClick={() => setConfirming(true)} data-testid="clear-history"><Trash2 className="size-4" />Clear history</Button>
        )}
      </div>

      {history.isLoading && (
        <div className="space-y-2" aria-busy="true" aria-label="Loading history">
          {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-[68px] rounded-xl" />)}
        </div>
      )}
      {history.isError && (
        <StatePanel type="error" title="Could not load your history" description={userFacingError(history.error)} actionLabel="Retry" onAction={() => void history.refetch()} />
      )}
      {history.isSuccess && history.data.length === 0 && (
        <StatePanel title="No browsing history yet" description="Projects you open will appear here. History is capped by the limit in Settings → Storage." />
      )}

      <ol className="relative space-y-0.5 before:absolute before:bottom-8 before:left-[35px] before:top-8 before:w-px before:bg-line" data-testid="history-list">
        {history.data?.map((entry) => (
          <li key={`${entry.repository.id}-${entry.viewedAt}`} className="history-row" data-history-item={entry.repository.fullName}>
            <span className="z-10 grid size-6 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-fg-3"><Clock3 className="size-3" /></span>
            <Avatar src={entry.repository.ownerAvatarUrl} name={entry.repository.owner} className="size-10 shrink-0 rounded-lg border border-line" />
            <button className="min-w-0 flex-1 text-left" onClick={() => openRepository(entry.repository)} aria-label={`Open ${entry.repository.fullName} again`}>
              <h2 className="truncate text-[13px] font-medium">{entry.repository.fullName}</h2>
              <p className="mt-0.5 truncate text-xs text-fg-2">{entry.repository.description || 'No description'}</p>
            </button>
            <div className="hidden w-44 shrink-0 text-right sm:block">
              <div className="text-xs text-fg-2">{relativeTime(entry.viewedAt)}</div>
              <div className="mt-0.5 text-[11px] text-fg-3">{fullDate(entry.viewedAt)}</div>
            </div>
            <Button variant="outline" size="sm" onClick={() => openRepository(entry.repository)}>Open again</Button>
          </li>
        ))}
      </ol>

      <Modal
        open={confirming}
        onOpenChange={setConfirming}
        title="Clear all browsing history?"
        description="This cannot be undone. Your favorites, collections and notes are not affected."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
          <Button variant="danger" loading={clear.isPending} onClick={() => clear.mutate()}><Trash2 className="size-4" />Clear history</Button>
        </div>
      </Modal>
    </div>
  );
}
