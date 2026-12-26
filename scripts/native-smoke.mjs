// Run by native-smoke.ps1. Only the live mode uses GitHub, and no mode calls paid AI.
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const [port, mode, dir, file, appId, pwsh] = process.argv.slice(2);
const chooseBackup = () => promisify(execFile)(pwsh, [
  '-NoProfile', '-File', join(import.meta.dirname, 'backup-dialog.ps1'), appId, basename(dir),
], { windowsHide: true, timeout: 25_000 });
const endpoint = 'http://127.0.0.1:' + port;
const live = mode === 'live';
const restart = mode === 'offline';
const note = '离线重启 · GitHubNote acceptance';
const nameFile = join(dir, 'project.txt');
const shot = (page, name) => page.screenshot({ path: join(dir, mode + '-' + name + '.png') });
const waitFor = async fn => {
  for (let i = 0; i < 120; i++) {
    const value = await fn();
    if (value) return value;
    await delay(200);
  }
  throw Error('The QA WebView2 session did not start.');
};

function dto(id) {
  const name = 'mock-' + id;
  const date = '2026-01-01T00:00:00Z';
  return {
    id, name, full_name: 'fixture/' + name, owner: { login: 'fixture', avatar_url: 'https://avatars.githubusercontent.com/u/1' },
    description: 'Native test fixture', html_url: 'https://github.com/fixture/' + name, language: 'Rust',
    topics: ['test'], stargazers_count: 123, watchers_count: 123, subscribers_count: 5,
    created_at: date, updated_at: date, pushed_at: date,
  };
}

await waitFor(() => fetch(endpoint + '/json/version').then(r => r.ok).catch(() => false));
const browser = await chromium.connectOverCDP(endpoint);
const context = browser.contexts()[0];
const page = await waitFor(() => context.pages().find(p => /^https?:\/\/tauri\.localhost\//.test(p.url())));
const errors = [];
page.on('pageerror', err => errors.push(err.name));
page.on('console', msg => { if (msg.type() === 'error' && /Content Security Policy|CORS policy/.test(msg.text())) errors.push(msg.text().slice(0, 220)); });
const calls = [];
page.on('response', res => {
  const url = new URL(res.url());
  if (url.hostname !== 'api.github.com') return;
  calls.push({ path: url.pathname, status: res.status(), page: url.searchParams.get('page') });
});
page.setDefaultTimeout(15000);
const nav = id => page.locator('[data-nav="' + id + '"]').click();
const testId = id => page.getByTestId(id);
const panel = testId('repository-panel');
const ipc = (command, args = {}) => page.evaluate(([name, params]) => window.__TAURI_INTERNALS__.invoke(name, params), [command, args]);
const check = expect.configure({ timeout: live ? 50000 : 12000 });
try {
  await waitFor(() => page.evaluate(() => Boolean(window.__TAURI_INTERNALS__)).catch(() => false));
  if (!live) await context.route('https://**/*', async route => {
    const url = new URL(route.request().url());
    if (restart || url.hostname !== 'api.github.com') return route.abort();
    const n = Number(url.searchParams.get('page') || 1);
    const offset = n * 100 + (url.searchParams.get('sort') === 'stars' ? 50 : 0);
    const data = url.pathname === '/search/repositories'
      ? { total_count: 90, incomplete_results: false, items: Array.from({ length: 30 }, (_, i) => dto(offset + i)) }
      : url.pathname.endsWith('/readme') ? { content: Buffer.from('# Desktop fixture').toString('base64'), encoding: 'base64' }
      : dto(Number(url.pathname.split('-').pop()));
    await route.fulfill({ json: data, headers: { 'access-control-allow-origin': '*' } });
  });
  if (restart) {
    await context.setOffline(true);
    const name = readFileSync(nameFile, 'utf8');
    await check(page.getByText('Offline · local library available')).toBeVisible();
    await check(testId('discover-feed')).toBeVisible();
    await nav('favorites');
    const saved = page.locator('[data-favorite]').first();
    await check(saved).toContainText(note);
    await check(saved).toHaveAttribute('data-favorite', name);
    await nav('history');
    await check(page.locator('[data-history-item]').first()).toHaveAttribute('data-history-item', name);
    await page.locator('[data-history-item]').first().getByRole('button').first().click();
    await check(panel.getByTestId('readme')).toBeVisible();
    console.log('PASS offline restart, saved project, note, history and cached README');
  } else {
    await check(testId('onboarding')).toBeVisible();
    await delay(600);
    await shot(page, 'welcome');
    await page.getByRole('button', { name: /skip for now/i }).click();
    const feed = testId('discover-feed');
    await check(feed).toBeVisible();
    const first = Number(await feed.getAttribute('data-total-items'));
    assert(first > 0);
    await delay(live ? 4500 : 500);
    await shot(page, 'discover');
    const card = page.locator('[data-repository]').first();
    const name = await card.getAttribute('data-repository');
    writeFileSync(nameFile, name);
    console.log('PASS', mode, 'home', first, 'projects, first:', name);
    await page.locator('#main-content').evaluate(el => el.scrollTo(0, el.scrollHeight));
    await check.poll(async () => Number(await feed.getAttribute('data-total-items'))).toBeGreaterThan(first);
    assert(calls.some(c => c.page === '2' && c.status === 200));
    console.log('PASS pagination', await feed.getAttribute('data-total-items'));
    await page.locator('#main-content').evaluate(el => el.scrollTo(0, 0));
    await page.locator('[data-repository="' + name + '"]').getByRole('heading').click();
    await check(panel.getByTestId('readme')).toBeVisible();
    assert(calls.some(c => c.path.endsWith('/readme') && c.status === 200));
    await delay(600);
    await shot(page, 'readme');
    await panel.getByRole('tab', { name: 'Notes' }).click();
    await panel.getByLabel('Notes', { exact: true }).fill(note);
    await panel.getByLabel('Learning status').selectOption('learning');
    await panel.getByTestId('save-notes').click();
    await check(page.getByText('Notes and learning status saved')).toBeVisible();
    await panel.getByTestId('collection-menu-trigger').click();
    await page.getByRole('menuitem', { name: /New collection/ }).click();
    await page.getByRole('dialog', { name: 'New collection' }).getByLabel('Name').fill('桌面 QA');
    await page.getByRole('button', { name: 'Create & add' }).click();
    await check(page.getByText(/Collection created and/)).toBeVisible();
    await panel.getByRole('tab', { name: /AI insights/ }).click();
    await check(panel).toContainText('Nothing is sent over the network');
    await panel.getByRole('checkbox').check();
    await panel.getByTestId('run-analysis').click();
    await check(testId('analysis-result')).toContainText('Mock Provider');
    await panel.getByRole('button', { name: 'Close details' }).click();
    await nav('search');
    await page.getByRole('button', { name: 'Filters' }).click();
    await page.getByLabel('Minimum stars').fill('91');
    await page.getByLabel('Maximum stars').fill('123');
    await page.getByLabel('Maximum stars').press('Enter');
    await check(testId('search-feed')).toBeVisible();
    console.log('PASS README, favorite, notes, collection, AI Mock and range search');
    const backup = await ipc('export_backup');
    const preview = await ipc('preview_backup', { json: backup });
    assert.equal(preview.bookmarks, 1);
    assert.equal(preview.collections, 1);
    assert.equal(preview.history, 1);
    await ipc('clear_history');
    assert.equal((await ipc('list_history')).length, 0);
    await ipc('restore_backup', { json: backup });
    assert.equal((await ipc('list_history')).length, 1);
    assert.equal((await ipc('list_collections'))[0].itemCount, 1);
    await nav('settings');
    await page.locator('[data-settings-section="backup"]').click();
    await Promise.all([chooseBackup(), testId('export-backup').click()]);
    await check(page.getByText(/Backup exported/)).toBeVisible();
    const exported = JSON.parse(readFileSync(join(dir, 'qa backup.json'), 'utf8'));
    assert.equal(exported.bookmarks[0].note, note);
    await Promise.all([chooseBackup(), testId('import-backup').click()]);
    await check(testId('backup-preview')).toContainText('Backup validated');
    await page.getByRole('button', {name: /Review and restore/}).click();
    await page.getByRole('dialog').getByRole('button', {name: 'Restore backup'}).click();
    await check(page.getByText('Backup restored')).toBeVisible();
    console.log('PASS Windows Save As and Open dialogs, JSON file, restore preview and confirmation');
    await page.locator('[data-settings-section="ai"]').click();
    await page.locator('[data-provider="custom"]').click();
    const marker = randomUUID();
    try {
      await page.getByLabel('API key', { exact: true }).fill(marker);
      await page.getByRole('button', { name: 'Save provider' }).click();
      await check(page.locator('[data-provider="custom"]')).toContainText('Key saved');
      assert(!(await ipc('export_backup')).includes(marker));
      assert(!JSON.stringify(await ipc('list_ai_providers')).includes(marker));
      assert(!await page.evaluate(value => JSON.stringify(localStorage).includes(value), marker));
      await page.getByRole('button', { name: 'Delete key' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Delete key' }).click();
      await check(page.locator('[data-provider="custom"]')).toContainText('Not configured');
    } finally {
      await ipc('delete_ai_provider', { id: 'custom' });
    }
    for (const suffix of ['', '-wal']) assert(!readFileSync(file + suffix).includes(marker));
    console.log('PASS native backup, restore, credential storage and deletion');
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT note FROM bookmarks').get().note, note);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM collection_items').get().n, 1);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { db.close(); }
  assert.deepEqual(errors.filter(e => !e.includes('img-src')), []);
  console.log('PASS SQLite integrity and relationships');
} catch (error) {
  await shot(page, 'failure').catch(() => {});
  console.error(errors.slice(0, 5));
  throw error;
} finally {
  console.log(JSON.stringify(calls));
  await browser.close();
}
