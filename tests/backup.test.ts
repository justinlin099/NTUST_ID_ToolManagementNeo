import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/main/store';
import { validateBackup, protectActiveDatabase } from '../src/main/backup';

test('完整備份通過，破損設定、缺表及關聯不完整時在還原前拒絕', async () => {
  const root = mkdtempSync(join(tmpdir(), 'neo-restore-test-'));
  const source = new Store(join(root, 'source.db'));
  source.setup('管理員', 'test-password');
  try {
    const good = join(root, 'good.db');
    await source.backup(good);
    assert.deepEqual(validateBackup(good), { version: 1 });
    const wrong = new Store(join(root, 'wrong.db'));
    wrong.setup('管理員', 'test-password');
    try {
      wrong.db.prepare("UPDATE settings SET value='null' WHERE key='tiles'").run();
      assert.throws(() => validateBackup(wrong.path), /設定格式/);
      wrong.db.exec('DROP TABLE returns');
      assert.throws(() => validateBackup(wrong.path), /完整/);
    } finally {
      wrong.close();
    }
    const invalid = join(root, 'invalid.db');
    const orphan = new Store(join(root, 'orphan.db'));
    orphan.setup('管理員', 'test-password');
    try {
      orphan.db.pragma('foreign_keys=OFF');
      orphan.db
        .prepare('INSERT INTO loan_items VALUES(?,?,?,?,?)')
        .run('orphan-item', 'missing-loan', null, '工具', 1);
      assert.throws(() => validateBackup(orphan.path), /關聯不完整/);
    } finally {
      orphan.close();
    }
    writeFileSync(invalid, 'not sqlite');
    assert.throws(() => validateBackup(invalid));
  } finally {
    source.close();
    rmSync(root, { recursive: true, force: true });
  }
});
test('禁止使用中資料庫與 WAL／SHM 作為輸出，Windows 大小寫變體同樣拒絕', () => {
  const root = mkdtempSync(join(tmpdir(), 'neo-path-test-'));
  const path = join(root, 'active.db');
  writeFileSync(path, 'test');
  try {
    assert.throws(() => protectActiveDatabase(path, path), /覆蓋/);
    assert.throws(() => protectActiveDatabase(path + '-wal', path), /覆蓋/);
    if (process.platform === 'win32')
      assert.throws(() => protectActiveDatabase(path.toUpperCase(), path), /覆蓋/);
    assert.doesNotThrow(() => protectActiveDatabase(join(root, 'export.csv'), path));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('笑話設定可備份還原，舊版缺少選項仍相容，損壞內容遭拒', async () => {
  const root = mkdtempSync(join(tmpdir(), 'neo-jokes-backup-'));
  const source = new Store(join(root, 'source.db'));
  try {
    const admin = source.setup('管理員', 'test-password');
    source.saveSettings(admin.id, { showSuccessJokes: 'true', successJokes: ['第一行\n第二行'] });
    const backup = join(root, 'backup.db');
    await source.backup(backup);
    assert.deepEqual(validateBackup(backup), { version: 1 });
    const reopened = new Store(backup);
    assert.deepEqual(JSON.parse(reopened.settings().successJokes), ['第一行\n第二行']);
    assert.equal(reopened.settings().showSuccessJokes, 'true');
    reopened.close();
    source.db.exec("DELETE FROM settings WHERE key IN ('successJokes','showSuccessJokes')");
    assert.deepEqual(validateBackup(source.path), { version: 1 });
    source.db.prepare('INSERT INTO settings VALUES(?,?)').run('successJokes', 'invalid JSON');
    assert.throws(() => validateBackup(source.path), /笑話資料損壞/);
  } finally {
    source.close();
    rmSync(root, { recursive: true, force: true });
  }
});
