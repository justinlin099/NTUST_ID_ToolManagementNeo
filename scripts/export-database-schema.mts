import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Store } from '../src/main/store';
import Database from '../src/main/sqlite';
import { importLegacy } from '../src/main/transfer';

// Only create synthetic databases. Never open the installed application's database.
const output = resolve(process.argv[2] ?? 'documentation/database');
mkdirSync(output, { recursive: true });
const temporary = mkdtempSync(join(tmpdir(), 'neo-schema-'));
const store = new Store(join(temporary, 'neo.db'));
const legacy = new Database(join(temporary, 'legacy.db'));
try {
  const baseTables = (
    store.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((r) => r.name);
  legacy.exec(
    'CREATE TABLE 成員(學號 TEXT,姓名 TEXT,電話 TEXT,卡號 TEXT); CREATE TABLE 借還記錄(學號卡號 TEXT,姓名 TEXT,電話 TEXT,借用工具 TEXT,借出時間 TEXT,歸還時間 TEXT,借審核助教 TEXT,還審核助教 TEXT);',
  );
  legacy.close();
  const admin = store.setup('結構匯出用虛構管理員', 'schema-export-only');
  importLegacy(store, admin.id, join(temporary, 'legacy.db'));
  const rows = store.db
    .prepare(
      "SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all() as { name: string; sql: string }[];
  const tables = rows.map(({ name, sql }) => ({
    name,
    sql,
    optional: !baseTables.includes(name),
    columns: store.db.pragma(`table_info('${name}')`),
    foreignKeys: store.db.pragma(`foreign_key_list('${name}')`),
    indexes: (store.db.pragma(`index_list('${name}')`) as { name: string }[]).map((index) => ({
      ...index,
      columns: store.db.pragma(`index_info('${index.name}')`),
    })),
  }));
  const indexes = store.db
    .prepare(
      "SELECT name,sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL ORDER BY name",
    )
    .all() as { name: string; sql: string }[];
  const sources = [
    'src/main/store.ts',
    'src/main/transfer.ts',
    'src/main/sqlite.ts',
    'src/main/kiosk.ts',
    'src/main/backup.ts',
    'src/shared/contracts.ts',
  ];
  const result = {
    projectVersion: JSON.parse(readFileSync('package.json', 'utf8')).version,
    schemaVersion: 1,
    baseTableCount: baseTables.length,
    tableCountAfterLegacyImport: tables.length,
    sqliteVersion: store.db.prepare('SELECT sqlite_version() version').get(),
    pragmas: {
      foreignKeys: store.db.pragma('foreign_keys'),
      journalMode: store.db.pragma('journal_mode'),
      busyTimeout: store.db.pragma('busy_timeout'),
    },
    sources: sources.map((path) => ({
      path,
      sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    })),
    tables,
    indexes,
  };
  writeFileSync(join(output, 'schema.json'), JSON.stringify(result, null, 2) + '\n');
  writeFileSync(
    join(output, 'schema.sql'),
    [
      '-- Tool Management Neo: structure only, no application or personal data.',
      '-- Generated from a fresh Store and an empty synthetic legacy import.',
      '-- legacy_raw is normally created only when importing a legacy database.',
      '-- This DDL does not initialize settings, staff or migration markers.',
      'PRAGMA foreign_keys = ON;',
      'PRAGMA journal_mode = WAL;',
      'PRAGMA busy_timeout = 5000;',
      ...tables.map(
        (table) =>
          `${table.optional ? '-- Optional: legacy import preservation table.\n' : ''}${table.sql};`,
      ),
      ...indexes.map((index) => `${index.sql};`),
      'INSERT OR IGNORE INTO schema_version(version) VALUES(1);',
      '',
    ]
      .join('\n\n')
      .trimEnd() + '\n',
  );
  console.log(
    JSON.stringify({
      baseTables: baseTables.length,
      withLegacyImport: tables.length,
      foreignKeys: tables.reduce((n, t) => n + t.foreignKeys.length, 0),
      output,
    }),
  );
} finally {
  try {
    legacy.close();
  } catch {
    /* It was closed before importing. */
  }
  store.close();
  const target = resolve(temporary);
  if (
    dirname(target).toLowerCase() !== resolve(tmpdir()).toLowerCase() ||
    !basename(target).startsWith('neo-schema-')
  )
    throw new Error('Refusing to remove an unexpected schema export directory.');
  rmSync(target, { recursive: true, force: true });
}
