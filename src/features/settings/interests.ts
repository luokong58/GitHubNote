import { Bot, Braces, Code2, Cpu, Database, Globe2, Layers3, Shield, Smartphone, Sparkles, TerminalSquare, TrendingUp, Gamepad2, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface InterestTag {
  /** Stable identifier stored in preferences. */
  id: string;
  label: string;
  /** Text used to narrow GitHub searches and to match repository metadata locally. */
  query: string;
  icon: LucideIcon;
}

export const INTEREST_TAGS: InterestTag[] = [
  { id: 'ai', label: 'Artificial Intelligence', query: 'artificial intelligence', icon: Sparkles },
  { id: 'agents', label: 'AI Agents', query: 'ai agent', icon: Bot },
  { id: 'python', label: 'Python', query: 'python', icon: Braces },
  { id: 'rust', label: 'Rust', query: 'rust', icon: Code2 },
  { id: 'cpp', label: 'C++ & Systems', query: 'c++', icon: Cpu },
  { id: 'web', label: 'Web Development', query: 'web', icon: Globe2 },
  { id: 'devtools', label: 'Developer Tools', query: 'developer tools', icon: Wrench },
  { id: 'cli', label: 'CLI & Terminal', query: 'cli', icon: TerminalSquare },
  { id: 'database', label: 'Databases', query: 'database', icon: Database },
  { id: 'data', label: 'Data Science', query: 'data science', icon: TrendingUp },
  { id: 'design', label: 'Design Systems', query: 'design system', icon: Layers3 },
  { id: 'mobile', label: 'Mobile', query: 'mobile', icon: Smartphone },
  { id: 'gamedev', label: 'Game Development', query: 'game', icon: Gamepad2 },
  { id: 'robotics', label: 'Robotics', query: 'robotics', icon: Bot },
  { id: 'security', label: 'Security', query: 'security', icon: Shield },
];

/** Resolves a stored interest id to the text used for searching and matching. */
export function interestQuery(id: string): string {
  return INTEREST_TAGS.find((tag) => tag.id === id)?.query ?? id;
}

export const MAX_INTERESTS = 12;
