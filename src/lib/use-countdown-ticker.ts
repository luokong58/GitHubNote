import { useEffect, useState } from 'react';

/** Re-renders once a second while `active`, so countdowns stay accurate without a timer running the rest of the time. */
export function useCountdownTicker(active: boolean): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => tick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
}
