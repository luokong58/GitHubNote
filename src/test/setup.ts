import '@testing-library/jest-dom/vitest';
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { githubClient } from '@/services/github';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/components/ui/confirm';
import { useToastStore } from '@/components/ui/toast';
import { useAppStore } from '@/stores/app-store';
import { useNetworkStore } from '@/stores/network-store';

// jsdom has no layout engine, and the masonry cannot place cards until the observer reports a
// container width (a real browser does that right after `observe`). Report a desktop width at once.
class ResizeObserverMock {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    const width = 1280;
    const entry = { target, contentRect: { x: 0, y: 0, top: 0, left: 0, right: width, bottom: 800, width, height: 800 } } as ResizeObserverEntry;
    queueMicrotask(() => this.callback([entry], this as unknown as ResizeObserver));
  }
  unobserve() {}
  disconnect() {}
}
class IntersectionObserverMock { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }
Object.defineProperty(window, 'ResizeObserver', { configurable: true, value: ResizeObserverMock });
Object.defineProperty(window, 'IntersectionObserver', { configurable: true, value: IntersectionObserverMock });
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({ matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() })),
});
if (typeof document.fonts === 'undefined') {
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } });
}
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}

afterEach(async () => {
  cleanup();
  // Let any background revalidation finish so no request leaks into the next test.
  await githubClient.waitForIdle();
  await githubClient.clearCache();
  queryClient.clear();
  localStorage.clear();
  useAppStore.setState({ page: 'discover', selectedRepository: null, searchQuery: '', searchRequest: 0, showFilters: false, settingsSection: null, scrollPositions: {} });
  useNetworkStore.setState({ online: true, rateLimits: {} });
  useConfirmStore.setState({ pending: null });
  useToastStore.setState({ items: [] });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
