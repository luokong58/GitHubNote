import { create } from 'zustand';
import { Button } from './button';
import { Modal } from './modal';

export interface ConfirmRequest {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
}

interface PendingConfirmation extends ConfirmRequest {
  settle: (confirmed: boolean) => void;
}

interface ConfirmState {
  pending: PendingConfirmation | null;
  ask: (request: ConfirmRequest) => Promise<boolean>;
  settle: (confirmed: boolean) => void;
}

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  pending: null,
  ask: (request) => new Promise<boolean>((settle) => set({ pending: { ...request, settle } })),
  settle: (confirmed) => {
    const current = get().pending;
    set({ pending: null });
    current?.settle(confirmed);
  },
}));

/**
 * Asks the reader before an action that would destroy their own data.
 * Resolves to `true` only when the confirm button is pressed.
 */
export function confirm(request: ConfirmRequest): Promise<boolean> {
  return useConfirmStore.getState().ask(request);
}

/** Singleton host; mount once next to the toast viewport. */
export function ConfirmHost() {
  const { pending, settle } = useConfirmStore();
  return (
    <Modal
      open={pending !== null}
      onOpenChange={(open) => { if (!open) settle(false); }}
      title={pending?.title ?? ''}
      description={pending?.description}
    >
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => settle(false)}>{pending?.cancelLabel ?? 'Cancel'}</Button>
        <Button variant="danger" onClick={() => settle(true)} data-testid="confirm-action">{pending?.confirmLabel}</Button>
      </div>
    </Modal>
  );
}
