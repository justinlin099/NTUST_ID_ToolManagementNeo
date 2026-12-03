import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/main/store';
import type { Tile } from '../src/shared/types';

test('舊安裝補回首頁連結，保留自訂、停用與排序，之後移除不會在重啟時復活', () => {
  const root = mkdtempSync(join(tmpdir(), 'neo-home-links-'));
  const path = join(root, 'tools.db');
  let store = new Store(path);
  try {
    const admin = store.setup('管理員', 'test-password');
    const defaults = JSON.parse(store.settings().tiles) as Tile[];
    const material = defaults.find((tile) => tile.title === '領材料')!;
    const custom: Tile[] = [
      {
        ...material,
        id: 'custom-material',
        target: 'https://example.com/new-form',
        enabled: false,
        order: 8,
      },
      {
        ...defaults.find((tile) => tile.title === '置物櫃')!,
        id: 'custom-locker',
        title: '櫃位登記',
        order: 2,
      },
      {
        ...material,
        id: 'custom-file',
        title: '工廠規則',
        kind: 'notice',
        target: '',
        subtitle: '原公告',
        order: 0,
      },
    ];
    store.saveSettings(admin.id, { tiles: custom });
    store.db.exec('DELETE FROM app_migrations'); // Simulate an installation before this upgrade.
    store.close();
    store = new Store(path);
    const migrated = JSON.parse(store.settings().tiles) as Tile[];
    assert.deepEqual(migrated.slice(0, custom.length), custom);
    assert.deepEqual(
      migrated.slice(custom.length).map((tile) => tile.title),
      ['危險木工機具使用', '大型暫放區', '工廠 LINE', '工廠 Instagram'],
    );
    assert.deepEqual(
      migrated.slice(custom.length).map((tile) => tile.order),
      [9, 10, 11, 12],
    );
    assert.equal(migrated.filter((tile) => tile.title === '領材料').length, 1);
    assert.equal(migrated.filter((tile) => tile.target.includes('/spreadsheets/')).length, 1);
    const edited = migrated.filter((tile) => tile.title !== '大型暫放區');
    edited.find((tile) => tile.title === '危險木工機具使用')!.enabled = false;
    store.saveSettings(admin.id, { tiles: edited });
    store.close();
    store = new Store(path);
    assert.deepEqual(JSON.parse(store.settings().tiles), edited);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
