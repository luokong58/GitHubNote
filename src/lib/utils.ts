import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export function compactNumber(value: number): string {
  return compact.format(value);
}

const full = new Intl.NumberFormat('en');

export function fullNumber(value: number): string {
  return full.format(value);
}

// The interface is written in English, so numbers and dates follow it rather than the region of
// the operating system; otherwise a Chinese or German Windows would mix formats inside one screen.
const dateTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const clock = new Intl.DateTimeFormat('en', { timeStyle: 'short' });

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const relativeRanges: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800],
  ['day', 86_400], ['hour', 3_600], ['minute', 60],
];

export function relativeTime(value: string | Date): string {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  if (Number.isNaN(seconds)) return 'unknown time';
  for (const [unit, size] of relativeRanges) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

export function fullDate(value: string | number | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return dateTime.format(date);
}

/** `1:05 PM` — the clock time of a moment such as a quota reset. */
export function fullTime(value: string | number | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return clock.format(date);
}

/** `8:05` or `1:02:03` for countdown-style quota resets. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${value >= 100 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}

/** `YYYY-MM-DD` for the date-based GitHub search qualifiers. */
export function isoDateDaysAgo(days: number, from = new Date()): string {
  const date = new Date(from.getTime() - days * 86_400_000);
  return date.toISOString().slice(0, 10);
}

export function maskSecret(value: string): string {
  if (value.length < 12) return '•'.repeat(8);
  return `${value.slice(0, 4)}${'•'.repeat(8)}${value.slice(-4)}`;
}

/** Only absolute HTTPS URLs may leave the application. */
export function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Colours follow GitHub Linguist where a well-known value exists. */
export const languageColors: Record<string, string> = {
  TypeScript: '#3178c6', JavaScript: '#f1e05a', Python: '#3572A5', Rust: '#dea584', Go: '#00ADD8',
  'C++': '#f34b7d', C: '#555555', 'C#': '#178600', Java: '#b07219', Kotlin: '#A97BFF', Swift: '#F05138',
  Dart: '#00B4AB', Ruby: '#701516', PHP: '#4F5D95', Shell: '#89e051', Vue: '#41b883', HTML: '#e34c26',
  CSS: '#563d7c', SCSS: '#c6538c', Lua: '#000080', Zig: '#ec915c', Elixir: '#6e4a7e', Haskell: '#5e5086',
  'Objective-C': '#438eff', 'Jupyter Notebook': '#DA5B0B', R: '#198CE7', MATLAB: '#e16737', TeX: '#3D6117',
  Dockerfile: '#384d54', Makefile: '#427819', Clojure: '#db5855', Erlang: '#B83998', Scala: '#c22d40',
  Solidity: '#AA6746', 'Vim Script': '#199f4b', Nix: '#7e7eff', GLSL: '#5686a5', Assembly: '#6E4C13',
};

const fallbackPalette = ['#6e8bd6', '#8f7fd4', '#5aa9a3', '#c48a6a', '#7f9e5f', '#b46f9c', '#5f93bd', '#a08a5c'];

export function languageColor(language: string | null | undefined): string {
  if (!language) return '#8b8b96';
  const known = languageColors[language];
  if (known) return known;
  let hash = 0;
  for (const char of language) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return fallbackPalette[hash % fallbackPalette.length];
}

/** Deterministic 0–1 value per repository id, used to vary card cover heights. */
export function stableUnit(id: number): number {
  return ((id * 2654435761) >>> 0) % 1000 / 1000;
}

export function repositoryKey(fullName: string): string {
  return fullName.toLowerCase();
}

export function initials(name: string): string {
  const parts = name.split(/[-_\s]+/).filter(Boolean);
  const letters = (parts.length > 1 ? parts.slice(0, 2).map((part) => part[0]) : name.slice(0, 2).split('')).join('');
  return letters.toUpperCase();
}
