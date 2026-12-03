import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Store } from '../src/main/store';
import { createArchive } from '../src/main/archive';
import { validateBackup } from '../src/main/backup';
import { parseCsv } from '../src/main/transfer';

test('一鍵封存的資料庫與 CSV 一致、保留部分歸還及笑話原文，不覆蓋現有檔案', async () => {
  const root = mkdtempSync(join(tmpdir(), 'neo-archive-'));
  const store = new Store(':memory:');
  const admin = store.setup('管理員', 'archive-test-password');
  try {
    const memberId = store.saveMember(admin.id, { studentNo: 'B11510001', name: '=測試學生' });
    store.bindCard(admin.id, memberId, '00010203');
    const loanId = store.checkout(admin.id, {
      memberId,
      items: [],
      manualItems: [{ name: '測試夾具', quantity: 2 }],
      requestId: 'archive-loan',
    });
    const itemId = store.loans().find((loan) => loan.id === loanId)!.items[0].id;
    store.returnItems(admin.id, { items: [{ itemId, quantity: 1 }], requestId: 'archive-return' });
    store.db.exec(
      'CREATE TABLE legacy_raw (id TEXT PRIMARY KEY,import_id TEXT,source_table TEXT,source_row INTEGER,raw_json TEXT)',
    );
    const joke = '測試，逗號\n第二行';
    store.db
      .prepare('INSERT INTO legacy_raw VALUES(?,?,?,?,?)')
      .run('joke1', 'synthetic', '笑話', 1, JSON.stringify({ 內容: joke }));
    store.db
      .prepare('INSERT INTO legacy_raw VALUES(?,?,?,?,?)')
      .run('joke2', 'synthetic', '笑話', 2, 'malformed preserved text');
    writeFileSync(join(root, 'existing.txt'), 'keep');
    const expected = store.loans();
    const folder = await createArchive(store, admin.id, root);
    assert.equal(realpathSync.native(dirname(folder)), realpathSync.native(root));
    assert.equal(readFileSync(join(root, 'existing.txt'), 'utf8'), 'keep');
    assert.deepEqual(validateBackup(join(folder, 'ToolManagementNeo.db')), { version: 1 });
    const snapshot = new Store(join(folder, 'ToolManagementNeo.db'));
    try {
      assert.deepEqual(snapshot.loans(), expected);
      assert.deepEqual(snapshot.members(), store.members());
    } finally {
      snapshot.close();
    }
    const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
    assert.equal(manifest.files.length, 6);
    for (const file of manifest.files)
      assert.equal(
        file.sha256,
        createHash('sha256')
          .update(readFileSync(join(folder, file.name)))
          .digest('hex'),
      );
    const members = parseCsv(readFileSync(join(folder, '成員.csv'), 'utf8'));
    assert.equal(members[1][1], "'=測試學生");
    assert.equal(members[1][5], '00010203');
    const loans = parseCsv(readFileSync(join(folder, '借還記錄.csv'), 'utf8'));
    assert.deepEqual(loans[1].slice(4, 8), ['測試夾具', '2', '1', '1']);
    const returns = parseCsv(readFileSync(join(folder, '歸還紀錄.csv'), 'utf8'));
    assert.equal(returns[1][3], '1');
    assert.equal(returns[1][4], expected[0].items[0].returns[0].returnedAt);
    const jokes = parseCsv(readFileSync(join(folder, '笑話.csv'), 'utf8'));
    assert.equal(jokes[1][2], joke);
    assert.equal(jokes[2][3], 'malformed preserved text');
    assert.deepEqual(store.loans(), expected);
    assert.notEqual(await createArchive(store, admin.id, root), folder);
    assert.equal(readdirSync(root).filter((name) => name.startsWith('.neo-archive-')).length, 0);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('助教不能封存；封存失敗清理當次暫存資料夾', async () => {
  const root = mkdtempSync(join(tmpdir(), 'neo-archive-failure-'));
  const store = new Store(':memory:');
  const admin = store.setup('管理員', 'archive-test-password');
  try {
    const assistant = store.saveStaff(admin.id, {
      name: '助教',
      password: 'assistant-password',
      role: 'assistant',
      enabled: true,
    });
    await assert.rejects(createArchive(store, assistant, root), /管理員/);
    assert.deepEqual(readdirSync(root), []);
    store.backup = async () => {
      throw new Error('simulated backup failure');
    };
    await assert.rejects(createArchive(store, admin.id, root), /simulated backup failure/);
    assert.deepEqual(readdirSync(root), []);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
