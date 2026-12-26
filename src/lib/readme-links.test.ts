import { describe, expect, it } from 'vitest';
import { isSafeExternalUrl, readmeSanitizeSchema, resolveReadmeSrcSet, resolveReadmeUrl, slugifyHeading, type ReadmeContext } from './readme-links';

const context: ReadmeContext = { owner: 'octocat', repo: 'project', branch: 'main' };

describe('README URL resolution', () => {
  it('keeps in-page anchors, absolute HTTPS URLs and mailto links', () => {
    expect(resolveReadmeUrl('#usage', context, 'link')).toBe('#usage');
    expect(resolveReadmeUrl('https://example.com/docs?a=1#b', context, 'link')).toBe('https://example.com/docs?a=1#b');
    expect(resolveReadmeUrl('mailto:hi@example.com', context, 'link')).toBe('mailto:hi@example.com');
  });

  it('upgrades protocol-relative URLs to HTTPS', () => {
    expect(resolveReadmeUrl('//cdn.example.com/logo.png', context, 'image')).toBe('https://cdn.example.com/logo.png');
  });

  it('points relative links at github.com and relative images at the raw CDN', () => {
    expect(resolveReadmeUrl('CONTRIBUTING.md', context, 'link')).toBe('https://github.com/octocat/project/blob/main/CONTRIBUTING.md');
    expect(resolveReadmeUrl('./docs/guide.md#install', context, 'link')).toBe('https://github.com/octocat/project/blob/main/docs/guide.md#install');
    expect(resolveReadmeUrl('docs/', context, 'link')).toBe('https://github.com/octocat/project/tree/main/docs/');
    expect(resolveReadmeUrl('docs/logo.png', context, 'image')).toBe('https://raw.githubusercontent.com/octocat/project/main/docs/logo.png');
  });

  it('drops every scheme that could execute script or downgrade the connection', () => {
    const hostile = ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<script>alert(1)</script>', 'http://example.com/a.png', 'vbscript:msgbox(1)', 'ftp://host/file', 'file:///C:/Windows/win.ini'];
    for (const value of hostile) {
      expect(resolveReadmeUrl(value, context, 'link'), value).toBeNull();
      expect(resolveReadmeUrl(value, context, 'image'), value).toBeNull();
    }
    expect(resolveReadmeUrl('   ', context, 'link')).toBeNull();
    expect(resolveReadmeUrl(null, context, 'link')).toBeNull();
    // A path made only of a query or anchor has no target.
    expect(resolveReadmeUrl('?', context, 'link')).toBeNull();
    expect(resolveReadmeUrl('#top', context, 'link')).toBe('#top');
  });

  it('encodes paths once and leaves already-escaped segments alone', () => {
    expect(resolveReadmeUrl('docs/中文 指南.md', context, 'link')).toBe('https://github.com/octocat/project/blob/main/docs/%E4%B8%AD%E6%96%87%20%E6%8C%87%E5%8D%97.md');
    expect(resolveReadmeUrl('docs/a%20b.md', context, 'link')).toBe('https://github.com/octocat/project/blob/main/docs/a%20b.md');
    expect(resolveReadmeUrl('docs/100%25.md', context, 'link')).toBe('https://github.com/octocat/project/blob/main/docs/100%25.md');
    expect(resolveReadmeUrl('docs/50%.md', context, 'link')).toBe('https://github.com/octocat/project/blob/main/docs/50%25.md');
  });

  it('resolves srcset candidates and drops unsafe ones', () => {
    expect(resolveReadmeSrcSet('a.png 1x, //cdn.example.com/b.png 2x, javascript:alert(1) 3x', context)).toBe('https://raw.githubusercontent.com/octocat/project/main/a.png 1x, https://cdn.example.com/b.png 2x');
    expect(resolveReadmeSrcSet('', context)).toBeNull();
    expect(resolveReadmeSrcSet('javascript:alert(1)', context)).toBeNull();
  });
});

describe('README headings and external links', () => {
  it('builds GitHub-style heading anchors', () => {
    expect(slugifyHeading('Getting Started')).toBe('getting-started');
    expect(slugifyHeading('What’s new? — 2026')).toBe('whats-new--2026');
    expect(slugifyHeading('配置 說明')).toBe('配置-說明');
    expect(slugifyHeading('a\u200bb')).toBe('ab');
  });

  it('only lets HTTPS URLs through to the system browser', () => {
    expect(isSafeExternalUrl('https://github.com/octocat/project')).toBe(true);
    for (const value of ['http://github.com', 'javascript:alert(1)', 'file:///C:/Windows/system32/cmd.exe', 'ms-settings:privacy', 'mailto:a@b.c', 'not a url', '']) {
      expect(isSafeExternalUrl(value), value).toBe(false);
    }
  });

  it('keeps the sanitizer allow-list closed to script and style injection', () => {
    const tags = readmeSanitizeSchema.tagNames ?? [];
    for (const tag of ['script', 'style', 'iframe', 'object', 'embed', 'form', 'link', 'meta', 'base']) expect(tags, tag).not.toContain(tag);
    // Elements whose text is never meant to be read are removed together with their content.
    for (const tag of ['script', 'style', 'title', 'iframe', 'noembed', 'noframes', 'xmp', 'plaintext', 'textarea']) expect(readmeSanitizeSchema.strip, tag).toContain(tag);
    expect(readmeSanitizeSchema.protocols?.href).toEqual(['https', 'mailto']);
    expect(readmeSanitizeSchema.protocols?.src).toEqual(['https']);
    expect(readmeSanitizeSchema.protocols?.srcSet).toEqual(['https']);
    const allowedNames = Object.values(readmeSanitizeSchema.attributes ?? {}).flat().map((entry) => Array.isArray(entry) ? entry[0] : entry);
    expect(allowedNames.length).toBeGreaterThan(20);
    // Neither event handlers nor inline styles can be smuggled through any element.
    expect(allowedNames.filter((name) => /^on/i.test(name) || name.toLowerCase() === 'style')).toEqual([]);
    // Task-list checkboxes may only be rendered as checked/unchecked state.
    const input = Object.fromEntries(
      (readmeSanitizeSchema.attributes?.input ?? []).filter((entry): entry is [string, RegExp] => Array.isArray(entry)),
    ) as Record<string, RegExp>;
    expect(Object.keys(input).sort()).toEqual(['disabled', 'type']);
    expect('checkbox'.match(input.type)).toBeTruthy();
    expect('text'.match(input.type)).toBeNull();
  });
});
