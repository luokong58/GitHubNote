import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { AnimatePresence } from 'motion/react';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import { ToastViewport } from '../ui/toast';
import { ConfirmHost } from '../ui/confirm';
import { RepositoryDetail } from '@/features/repository/RepositoryDetail';
import { useAppStore } from '@/stores/app-store';
import { cn } from '@/lib/utils';
import { ScrollContainerContext } from '@/components/repository/Masonry';

/**
 * Application frame: collapsible navigation, a global search bar and one
 * scrolling content area. Repository details open as a floating panel above
 * the content, which keeps the current page (and its scroll position) alive.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const page = useAppStore((state) => state.page);
  const selectedRepository = useAppStore((state) => state.selectedRepository);
  const panelOpen = Boolean(selectedRepository);

  // Return to the previous scroll offset whenever a page is (re)entered.
  useLayoutEffect(() => {
    if (!scroller) return;
    scroller.scrollTop = useAppStore.getState().scrollPositions[page] ?? 0;
  }, [page, scroller]);

  useEffect(() => {
    if (!scroller) return;
    const remember = () => useAppStore.getState().saveScroll(page, scroller.scrollTop);
    scroller.addEventListener('scroll', remember, { passive: true });
    return () => scroller.removeEventListener('scroll', remember);
  }, [scroller, page]);

  return (
    <div className="flex h-full overflow-hidden bg-background text-foreground" data-testid="app-shell">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <div className="relative min-h-0 flex-1">
          <main
            ref={setScroller}
            id="main-content"
            data-scroll-container
            aria-hidden={panelOpen}
            className={cn('absolute inset-0 overflow-y-auto', panelOpen && 'scroll-lock')}
          >
            <ScrollContainerContext.Provider value={scroller}>{children}</ScrollContainerContext.Provider>
          </main>
          <AnimatePresence>
            {selectedRepository && <RepositoryDetail key={selectedRepository.id} repository={selectedRepository} />}
          </AnimatePresence>
        </div>
      </div>
      <ToastViewport />
      <ConfirmHost />
    </div>
  );
}
