import { useQuery } from '@tanstack/react-query';
import { Bookmark, Clock3, Compass, Flame, FolderHeart, History, PanelLeftClose, PanelLeftOpen, Search, Settings, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AppPage } from '@/types';
import { useAppStore } from '@/stores/app-store';
import { usePreferences } from '@/features/settings/use-preferences';
import { backend } from '@/services/backend';
import { cn } from '@/lib/utils';
import { Brand } from '../ui/brand';

interface NavItem { id: AppPage; label: string; icon: LucideIcon }

const mainNav: NavItem[] = [
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'trending', label: 'Trending', icon: Flame },
  { id: 'latest', label: 'Latest', icon: Clock3 },
  { id: 'search', label: 'Search', icon: Search },
];
const libraryNav: NavItem[] = [
  { id: 'favorites', label: 'Favorites', icon: Bookmark },
  { id: 'collections', label: 'Collections', icon: FolderHeart },
  { id: 'history', label: 'History', icon: History },
];

export function Sidebar() {
  const page = useAppStore((state) => state.page);
  const setPage = useAppStore((state) => state.setPage);
  const { preferences, patch } = usePreferences();
  const collapsed = preferences?.sidebarCollapsed ?? false;
  const bookmarks = useQuery({ queryKey: ['bookmarks'], queryFn: () => backend.listBookmarks() });
  const collections = useQuery({ queryKey: ['collections'], queryFn: () => backend.listCollections() });
  const counts: Partial<Record<AppPage, number>> = {
    favorites: bookmarks.data?.length,
    collections: collections.data?.length,
  };

  const renderItem = ({ id, label, icon: Icon }: NavItem) => {
    const count = counts[id];
    return (
      <button
        key={id}
        className={cn('nav-item', page === id && 'active')}
        onClick={() => setPage(id)}
        title={collapsed ? label : undefined}
        aria-current={page === id ? 'page' : undefined}
        data-nav={id}
      >
        <Icon className="size-[18px] shrink-0" strokeWidth={1.8} />
        {!collapsed && <span>{label}</span>}
        {!collapsed && count !== undefined && count > 0 && <span className="nav-count">{count}</span>}
      </button>
    );
  };

  const toggle = (
    <button
      className="grid size-8 place-items-center rounded-lg text-fg-3 transition hover:bg-fill hover:text-foreground"
      onClick={() => void patch({ sidebarCollapsed: !collapsed })}
      aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
    >
      {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
    </button>
  );

  return (
    <aside className="sidebar" style={{ width: collapsed ? 68 : 232 }} aria-label="Main navigation" data-collapsed={collapsed}>
      <div className={cn('mb-7 flex h-10 items-center', collapsed ? 'justify-center' : 'justify-between pl-1')}>
        <Brand compact={collapsed} />
        {!collapsed && toggle}
      </div>
      {collapsed && <div className="mb-4 flex justify-center">{toggle}</div>}
      <nav className="space-y-1" aria-label="Explore">{mainNav.map(renderItem)}</nav>
      {collapsed
        ? <div className="mx-auto my-5 h-px w-6 bg-line-strong" />
        : <div className="mb-2 mt-7 px-3 text-[11px] font-semibold uppercase tracking-[.14em] text-fg-4">Your library</div>}
      <nav className="space-y-1" aria-label="Your library">{libraryNav.map(renderItem)}</nav>
      <div className="mt-auto space-y-1 pt-4">
        {!collapsed && (
          <button
            className="mb-3 w-full rounded-xl border border-line bg-fill p-3 text-left transition hover:bg-fill-hover"
            onClick={() => useAppStore.getState().openSettings('ai')}
          >
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <Sparkles className="size-3.5 text-accent" />AI, on your terms
            </div>
            <p className="mt-1 text-xs leading-relaxed text-fg-3">Bring your own key, or explore with the built-in Mock.</p>
          </button>
        )}
        {renderItem({ id: 'settings', label: 'Settings', icon: Settings })}
      </div>
    </aside>
  );
}
