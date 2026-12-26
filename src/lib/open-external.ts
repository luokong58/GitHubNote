import { openUrl } from '@tauri-apps/plugin-opener';
import { isTauri } from '@tauri-apps/api/core';
import { safeExternalUrl } from '@/lib/utils';

export async function openExternal(url: string): Promise<void> {
  const safe = safeExternalUrl(url);
  if (!safe) throw new Error('Only valid HTTPS external links can be opened.');
  if (isTauri()) await openUrl(safe);
  else window.open(safe, '_blank', 'noopener,noreferrer');
}
