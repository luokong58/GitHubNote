import { z } from 'zod';
import type { Contributor, Repository } from '@/types';

/**
 * GitHub serves every repository, owner and avatar page over HTTPS. Rejecting
 * other schemes at the boundary keeps hostile values away from the UI entirely;
 * `openExternal` validates again at the point of use.
 */
const githubUrl = z.url({ protocol: /^https$/ });

const ownerSchema = z.object({
  login: z.string().min(1),
  avatar_url: githubUrl,
  html_url: githubUrl.optional().default('https://github.com'),
});

/**
 * Shape of a repository object returned by the official GitHub REST API.
 * Everything optional is given a safe default so a response missing a newer or
 * rarely populated field is still usable instead of being rejected outright.
 */
export const repositoryDtoSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  full_name: z.string(),
  owner: ownerSchema,
  description: z.string().nullable(),
  html_url: githubUrl,
  // The homepage is whatever the owner typed; `openExternal` sanitizes it on use.
  homepage: z.string().nullable().optional(),
  language: z.string().nullable(),
  topics: z.array(z.string()).optional().default([]),
  stargazers_count: z.number().default(0),
  forks_count: z.number().default(0),
  // `watchers_count` duplicates the star count in the REST API; `subscribers_count`
  // is the number of people actually watching the repository.
  subscribers_count: z.number().optional(),
  watchers_count: z.number().default(0),
  open_issues_count: z.number().default(0),
  license: z.object({ spdx_id: z.string().nullable(), name: z.string().nullable().optional() }).nullable().optional(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
  pushed_at: z.iso.datetime().nullable().optional(),
  default_branch: z.string().default('main'),
  size: z.number().default(0),
});

export type RepositoryDto = z.infer<typeof repositoryDtoSchema>;

export const searchResponseSchema = z.object({
  total_count: z.number(),
  incomplete_results: z.boolean(),
  items: z.array(repositoryDtoSchema),
});

export const readmeResponseSchema = z.object({
  content: z.string(),
  encoding: z.string(),
  download_url: githubUrl.nullable().optional(),
});

export const contributorDtoSchema = z.object({
  login: z.string(),
  avatar_url: githubUrl,
  contributions: z.number(),
  html_url: githubUrl,
});

export const userDtoSchema = z.object({
  login: z.string(),
  name: z.string().nullable(),
  avatar_url: githubUrl,
  html_url: githubUrl,
  bio: z.string().nullable(),
  public_repos: z.number(),
  followers: z.number(),
});

export const rateLimitResponseSchema = z.object({
  resources: z.record(z.string(), z.object({
    limit: z.number(),
    remaining: z.number(),
    reset: z.number(),
    used: z.number(),
  })),
});

export function toRepository(dto: RepositoryDto): Repository {
  return {
    id: dto.id,
    name: dto.name,
    fullName: dto.full_name,
    owner: dto.owner.login,
    ownerAvatarUrl: dto.owner.avatar_url,
    description: dto.description?.trim() || '',
    htmlUrl: dto.html_url,
    homepage: dto.homepage || null,
    language: dto.language,
    topics: dto.topics,
    stars: dto.stargazers_count,
    forks: dto.forks_count,
    watchers: dto.subscribers_count ?? dto.watchers_count,
    openIssues: dto.open_issues_count,
    license: dto.license?.spdx_id && dto.license.spdx_id !== 'NOASSERTION'
      ? dto.license.spdx_id
      : dto.license?.name ?? null,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    pushedAt: dto.pushed_at ?? dto.updated_at,
    defaultBranch: dto.default_branch,
    size: dto.size,
  };
}

export function toContributor(dto: z.infer<typeof contributorDtoSchema>): Contributor {
  return {
    login: dto.login,
    avatarUrl: dto.avatar_url,
    contributions: dto.contributions,
    htmlUrl: dto.html_url,
  };
}

export function decodeReadme(content: string): string {
  const binary = atob(content.replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
