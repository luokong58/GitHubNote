import { create } from 'zustand';
import type { RateLimitInfo } from '@/types';

interface NetworkState {
  online: boolean;
  /** Latest rate-limit snapshot per GitHub resource ("core", "search"). */
  rateLimits: Record<string, RateLimitInfo>;
  setOnline: (online: boolean) => void;
  setRateLimit: (info: RateLimitInfo) => void;
}

export const useNetworkStore = create<NetworkState>((set) => ({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  rateLimits: {},
  setOnline: (online) => set({ online }),
  setRateLimit: (info) => set((state) => ({ rateLimits: { ...state.rateLimits, [info.resource]: info } })),
}));

/** Seconds until the given resource's quota window resets, or 0 when it is not exhausted. */
export function secondsUntilReset(info: RateLimitInfo | undefined): number {
  if (!info || info.remaining > 0) return 0;
  return Math.max(0, info.reset - Math.floor(Date.now() / 1000));
}
