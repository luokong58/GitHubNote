import { Component, useEffect, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { Brand } from '@/components/ui/brand';
import { ToastViewport } from '@/components/ui/toast';
import { StatePanel } from '@/components/ui/state-panel';
import { DiscoverPage } from '@/features/discovery/DiscoverPage';
import { TrendingPage } from '@/features/discovery/TrendingPage';
import { LatestPage } from '@/features/discovery/LatestPage';
import { SearchPage } from '@/features/search/SearchPage';
import { FavoritesPage } from '@/features/library/FavoritesPage';
import { CollectionsPage } from '@/features/library/CollectionsPage';
import { HistoryPage } from '@/features/history/HistoryPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { OnboardingPage } from '@/features/onboarding/OnboardingPage';
import { usePreferences } from '@/features/settings/use-preferences';
import { useAppStore } from '@/stores/app-store';
import { queryClient } from '@/lib/query-client';
import { useNetworkStatus } from '@/lib/use-network-status';
import type { AppPage } from '@/types';

const pages: Record<AppPage, ComponentType> = {
  discover: DiscoverPage,
  trending: TrendingPage,
  latest: LatestPage,
  search: SearchPage,
  favorites: FavoritesPage,
  collections: CollectionsPage,
  history: HistoryPage,
  settings: SettingsPage,
};

/**
 * Last line of defence against a rendering error turning into a blank window.
 * It never clears user data; recovery is a reload of the interface only.
 */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('GitHubNote interface error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid size-full place-items-center bg-background px-6 text-foreground">
        <div className="state-panel">
          <div className="state-icon"><AlertTriangle className="size-6 text-warning" /></div>
          <h3>Something went wrong in the interface</h3>
          <p>Your favorites, notes and collections are stored locally and are not affected. Reloading the interface fixes most issues.</p>
          <Button variant="primary" onClick={() => window.location.reload()}><RotateCw className="size-4" />Reload GitHubNote</Button>
        </div>
      </div>
    );
  }
}

function Startup() {
  return (
    <div className="grid size-full place-items-center bg-background text-foreground" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <Brand />
        <div className="h-1 w-28 overflow-hidden rounded-full bg-fill">
          <div className="h-full w-1/2 animate-pulse rounded-full bg-accent" />
        </div>
        <p className="text-xs text-fg-3">Opening your local library…</p>
      </div>
    </div>
  );
}

function GitHubNoteApp() {
  useNetworkStatus();
  const page = useAppStore((state) => state.page);
  const { preferences, isLoading, error } = usePreferences();
  const client = useQueryClient();
  const theme = preferences?.theme ?? 'dark';

  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light');
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  if (isLoading) return <Startup />;
  if (error || !preferences) {
    return (
      <div className="grid size-full place-items-center bg-background px-6 text-foreground">
        <StatePanel
          type="error"
          title="GitHubNote could not open its local library"
          description={`${error instanceof Error && error.message ? error.message : 'The local database is unavailable.'} Your data has not been modified.`}
          actionLabel="Try again"
          onAction={() => void client.invalidateQueries({ queryKey: ['preferences'] })}
        />
      </div>
    );
  }
  if (!preferences.onboardingComplete) return <><OnboardingPage /><ToastViewport /></>;

  const Page = pages[page] ?? DiscoverPage;
  return (
    <AppShell>
      <motion.div key={page} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
        <Page />
      </motion.div>
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <GitHubNoteApp />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
