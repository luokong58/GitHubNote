import { save, open } from '@tauri-apps/plugin-dialog';
import { writeTextFile, readTextFile, stat } from '@tauri-apps/plugin-fs';
import { isTauri } from '@tauri-apps/api/core';

export async function saveTextFile(contents: string, suggestedName: string): Promise<boolean> {
  if (isTauri()) {
    const path = await save({ defaultPath: suggestedName, filters: [{ name: 'GitHubNote Backup', extensions: ['json'] }] });
    if (!path) return false;
    if (!path.toLowerCase().endsWith('.json')) throw new Error('Select a JSON file.');
    await writeTextFile(path, contents);
    return true;
  }
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = suggestedName; anchor.click();
  URL.revokeObjectURL(url);
  return true;
}

export async function pickTextFile(): Promise<{ name: string; contents: string } | null> {
  if (isTauri()) {
    const path = await open({ multiple: false, directory: false, filters: [{ name: 'GitHubNote Backup', extensions: ['json'] }] });
    if (!path || typeof path !== 'string') return null;
    if (!path.toLowerCase().endsWith('.json') || (await stat(path)).size > 25_000_000) throw new Error('Select a JSON backup up to 25 MB.');
    return { name: path.split(/[\\/]/).pop() ?? 'backup.json', contents: await readTextFile(path) };
  }
  return new Promise((resolve) => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json';
    input.onchange = async () => { const file = input.files?.[0]; resolve(file ? { name: file.name, contents: await file.text() } : null); };
    input.oncancel = () => resolve(null); input.click();
  });
}
