import { describe, expect, it, afterEach } from 'vitest';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppStore } from '../src/main/services/store';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mm_test_store_'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('AppStore persistence & v1 migration', () => {
  it('migrates legacy v1 localStorage snapshot atomically and only once', async () => {
    const dir = await makeTempDir();
    const store = new AppStore(dir);
    await store.init();
    expect(store.needsV1Migration()).toBe(true);

    await store.migrateFromV1({
      settings: {
        alwaysOnTop: true,
        browser: 'firefox',
        syncLimitFiles: 1500,
      },
      filters: {
        project: 'az',
      },
      workspace: 'C:\\Edits',
      favorites: [
        { name: 'SFX', path: 'D:\\Assets\\SFX' },
        { name: 'SFX DUP', path: 'd:\\assets\\sfx' },
      ],
      hotlinks: [{ id: '1', label: 'YouTube', url: 'https://youtube.com' }],
      logSlots: ['YouTube', 'TikTok'],
      logsData: {
        YouTube: { img: 'C:\\Logs\\yt.png', date: '2026-08-01 12:00:00' },
      },
      projectOrders: { 'C:\\Edits': ['ProjB', 'ProjA'] },
      folderOrders: { 'C:\\Edits\\ProjA': ['Audio', 'Raw'] },
      projectNotes: {
        'C:\\Edits\\ProjA': {
          text: 'Hello notes',
          sourceUrl: 'https://youtu.be/abc',
          timestamps: [{ id: 't1', time: '1:23', note: 'drop' }],
        },
      },
    });

    expect(store.needsV1Migration()).toBe(false);

    // Reload from disk in a fresh instance
    const reloaded = new AppStore(dir);
    await reloaded.init();
    expect(reloaded.needsV1Migration()).toBe(false);
    expect(reloaded.getSettings().alwaysOnTop).toBe(true);
    expect(reloaded.getSettings().browser).toBe('firefox');
    expect(reloaded.getSettings().syncLimitFiles).toBe(1500);
    expect(reloaded.getFilters().project).toBe('az');
    expect(reloaded.getWorkspacePath()).toBe('C:\\Edits');
    expect(reloaded.getBins()).toHaveLength(1);
    expect(reloaded.getHotlinks()).toHaveLength(1);
    expect(reloaded.getLogs().slots).toEqual(['YouTube', 'TikTok']);
    expect(reloaded.getLogs().data.YouTube.updatedAt).toBeGreaterThan(0);
    expect(reloaded.getProjectOrder('c:\\edits')).toEqual(['ProjB', 'ProjA']);
    expect(reloaded.getFolderOrder('c:\\edits\\proja')).toEqual(['Audio', 'Raw']);

    const notes = reloaded.getProjectNotes('c:\\edits\\proja');
    expect(notes.text).toBe('Hello notes');
    expect(notes.tabs).toHaveLength(1);
    expect(notes.tabs[0].sourceUrl).toBe('https://youtu.be/abc');
    expect(notes.tabs[0].timestamps).toHaveLength(1);
  });

  it('caches and invalidates folder stats under a prefix', async () => {
    const dir = await makeTempDir();
    const store = new AppStore(dir);
    await store.init();

    const parent = path.join(dir, 'Proj');
    const child = path.join(parent, 'Raw');
    const other = path.join(dir, 'Other');

    store.setCachedStats(parent, { count: 5, size: 500, time: 100 });
    store.setCachedStats(child, { count: 3, size: 300, time: 100 });
    store.setCachedStats(other, { count: 1, size: 100, time: 100 });

    store.invalidateStatsUnder(child);
    expect(store.getCachedStats(child)).toBeUndefined();
    expect(store.getCachedStats(parent)).toBeUndefined();
    expect(store.getCachedStats(other)?.count).toBe(1);

    await store.flushStatsCache();
  });

  it('tracks pinned and up to 10 recent workspaces and persists project templates', async () => {
    const dir = await makeTempDir();
    const store = new AppStore(dir);
    await store.init();

    // Seed 12 unpinned workspaces; only 10 most recent should remain
    for (let i = 1; i <= 12; i++) {
      await store.setWorkspacePath(path.join(dir, `ws_${i}`));
    }
    expect(store.getWorkspaces().filter((w) => !w.pinned)).toHaveLength(10);

    // Pin one workspace and verify it stays pinned across reload
    const pinnedPath = path.join(dir, 'ws_12');
    await store.setWorkspacePinned(pinnedPath, true);
    expect(store.getWorkspaces().find((w) => w.path === pinnedPath)?.pinned).toBe(true);

    // Default seeded templates: Empty (locked) + Standard Edit (deletable), no K-Pop edit
    const seeded = store.getTemplates();
    expect(seeded.map((t) => t.name)).toEqual(['Empty', 'Standard Edit']);
    expect(seeded.find((t) => t.id === 'empty')?.builtIn).toBe(true);
    expect(seeded.find((t) => t.id === 'standard-edit')?.builtIn).toBe(false);

    const customTemplates = [
      ...seeded,
      { id: 'custom-1', name: 'Reel Edit', folders: ['Raw/Clips', 'Audio', 'Exports'] },
    ];
    await store.saveTemplates(customTemplates, 'custom-1');

    const reloaded = new AppStore(dir);
    await reloaded.init();
    expect(reloaded.getWorkspaces().find((w) => w.path === pinnedPath)?.pinned).toBe(true);
    expect(reloaded.getDefaultTemplateId()).toBe('custom-1');
    expect(reloaded.getTemplates().find((t) => t.id === 'custom-1')?.folders).toEqual([
      'Raw/Clips',
      'Audio',
      'Exports',
    ]);

    // Verify skipZipExtraction defaults to false and persists cleanly
    expect(reloaded.getSettings().skipZipExtraction).toBe(false);
    await reloaded.saveSettings({ ...reloaded.getSettings(), skipZipExtraction: true });
    const reloaded2 = new AppStore(dir);
    await reloaded2.init();
    expect(reloaded2.getSettings().skipZipExtraction).toBe(true);
  });

  it('migrates legacy saved templates by removing K-Pop edit and unlocking Standard Edit', async () => {
    const dir = await makeTempDir();
    await fsp.writeFile(
      path.join(dir, 'workspaces.json'),
      JSON.stringify({
        workspacePath: '',
        workspaces: [],
        bins: [],
        templates: [
          { id: 'empty', name: 'Empty', folders: [], builtIn: true },
          { id: 'standard-edit', name: 'Standard edit', folders: ['Footage'], builtIn: true },
          { id: 'kpop-edit', name: 'K-Pop edit', folders: ['Raw/MV'], builtIn: true },
        ],
        defaultTemplateId: 'kpop-edit',
      }),
      'utf8'
    );

    const store = new AppStore(dir);
    await store.init();
    const templates = store.getTemplates();
    expect(templates.map((t) => t.id)).toEqual(['empty', 'standard-edit']);
    expect(templates[1].name).toBe('Standard Edit');
    expect(templates[1].builtIn).toBe(false);
    expect(store.getDefaultTemplateId()).toBe('empty');
  });
});
