import { create } from 'zustand';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react';

type Tone = 'success' | 'error' | 'info';
interface ToastItem { id: number; message: string; tone: Tone }
interface ToastState { items: ToastItem[]; push: (message: string, tone?: Tone) => void; dismiss: (id: number) => void }

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (message, tone = 'info') => {
    const id = Date.now() + Math.random();
    set((state) => ({ items: [...state.items, { id, message, tone }] }));
    window.setTimeout(() => set((state) => ({ items: state.items.filter((item) => item.id !== id) })), 4_000);
  },
  dismiss: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
}));

export const toast = (message: string, tone: Tone = 'info') => useToastStore.getState().push(message, tone);

export function ToastViewport() {
  const { items, dismiss } = useToastStore();
  return <div className="toast-viewport" aria-live="polite"><AnimatePresence>
    {items.map((item) => {
      const Icon = item.tone === 'success' ? CheckCircle2 : item.tone === 'error' ? CircleAlert : Info;
      return <motion.div key={item.id} className={`toast toast-${item.tone}`} initial={{ opacity: 0, y: 16, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 30 }}>
        <Icon className="size-4 shrink-0" /><span>{item.message}</span><button onClick={() => dismiss(item.id)} aria-label="Dismiss notification"><X className="size-4" /></button>
      </motion.div>;
    })}
  </AnimatePresence></div>;
}
