import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import Database from './sqlite';
import { settingsSchema } from '../shared/contracts';

function canonicalPath(path: string) {
  const full = resolve(path);
  const canonical = existsSync(full)
    ? realpathSync.native(full)
    : join(realpathSync.native(dirname(full)), basename(full));
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}
export function protectActiveDatabase(destination: string, database: string) {
  const target = canonicalPath(destination);
  for (const suffix of ['', '-wal', '-shm'])
    if (target === canonicalPath(database + suffix))
      throw new Error('不可覆蓋使用中的資料庫或其日誌');
}

export function validateBackup(path: string) {
  const candidate = new Database(path, { readonly: true });
  try {
    const integrity = candidate.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok')
      throw new Error('備份檔案損壞');
    const tables = new Set(
      (
        candidate.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {
          name: string;
        }[]
      ).map((row) => row.name),
    );
    for (const table of [
      'schema_version',
      'members',
      'cards',
      'tools',
      'loans',
      'loan_items',
      'returns',
      'staff',
      'settings',
      'audit',
      'legacy_imports',
    ])
      if (!tables.has(table)) throw new Error('不是完整的 Neo 備份');
    const versions = candidate.prepare('SELECT version FROM schema_version').all();
    if (versions.length !== 1 || versions[0].version !== 1) throw new Error('備份版本不相容');
    if (candidate.prepare('PRAGMA foreign_key_check').all().length)
      throw new Error('備份資料關聯不完整');
    if (tables.has('staff_cards')) {
      const cards = candidate.prepare('SELECT uid,active FROM staff_cards').all();
      if (
        cards.some(
          (c) =>
            typeof c.uid !== 'string' ||
            !/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/.test(c.uid) ||
            ![0, 1].includes(Number(c.active)),
        )
      )
        throw new Error('備份的助教卡資料不正確');
    }
    if (!candidate.prepare("SELECT id FROM staff WHERE enabled=1 AND role='admin' LIMIT 1").get())
      throw new Error('備份缺少啟用的管理員');
    const settings = Object.fromEntries(
      (
        candidate.prepare('SELECT key,value FROM settings').all() as {
          key: string;
          value: string;
        }[]
      ).map((row) => [row.key, row.value]),
    );
    for (const key of [
      'title',
      'subtitle',
      'announcement',
      'tiles',
      'readerPort',
      'readerBaud',
      'textScale',
    ])
      if (!(key in settings)) throw new Error(`備份缺少設定：${key}`);
    let tiles: unknown;
    try {
      tiles = JSON.parse(settings.tiles);
    } catch {
      throw new Error('備份的圖塊資料損壞');
    }
    let successJokes: unknown;
    try {
      successJokes =
        settings.successJokes === undefined ? undefined : JSON.parse(settings.successJokes);
    } catch {
      throw new Error('備份的笑話資料損壞');
    }
    const { tiles: _tiles, successJokes: _jokes, ...plain } = settings;
    if (!settingsSchema.safeParse({ ...plain, tiles, successJokes }).success)
      throw new Error('備份的首頁或讀卡設定格式不正確');
    if (
      candidate.prepare('SELECT id FROM loan_items WHERE quantity<1 LIMIT 1').get() ||
      candidate.prepare('SELECT id FROM returns WHERE quantity<1 LIMIT 1').get()
    )
      throw new Error('備份含有不合法的借還數量');
    if (
      candidate
        .prepare(
          'SELECT li.id FROM loan_items li WHERE (SELECT COALESCE(SUM(r.quantity),0) FROM returns r WHERE r.item_id=li.id)>li.quantity LIMIT 1',
        )
        .get()
    )
      throw new Error('備份含有超額歸還紀錄');
    return { version: 1 };
  } finally {
    candidate.close();
  }
}
