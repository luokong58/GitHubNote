import { useEffect } from 'react';
import { useNetworkStore } from '@/stores/network-store';

export function useNetworkStatus() {
  const setOnline = useNetworkStore((state) => state.setOnline);
  useEffect(() => {
    const online = () => setOnline(true);
    const offline = () => setOnline(false);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', offline); };
  }, [setOnline]);
}
