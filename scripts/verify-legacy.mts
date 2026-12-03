import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { Store } from '../src/main/store';
import { importLegacy, previewLegacy } from '../src/main/transfer';

const source = process.argv[2];
if (!source) throw new Error('Usage: node --import tsx scripts/verify-legacy.mts <Tools.db>');
const digest = () => createHash('sha256').update(readFileSync(source)).digest('hex');
const original = digest();
const root = mkdtempSync(join(tmpdir(), 'neo-legacy-verification-'));
const store = new Store(':memory:');
try {
  const admin = store.setup('驗證管理員', 'temporary-verification-password');
  const preview = previewLegacy(source);
  const start = performance.now();
  const report = importLegacy(store, admin.id, source);
  assert.equal(store.loans().length, preview.loans);
  assert.equal(
    (
      store.db.prepare("SELECT COUNT(*) n FROM legacy_raw WHERE source_table='借還記錄'").get() as {
        n: number;
      }
    ).n,
    preview.loans,
  );
  const backup = join(root, 'backup.db');
  await store.backup(backup);
  const restored = new Store(backup);
  try {
    assert.equal(restored.loans().length, preview.loans);
    assert.equal(restored.members().length, store.members().length);
  } finally {
    restored.close();
  }
  assert.equal(digest(), original, '來源資料庫不可被修改');
  console.log(
    JSON.stringify(
      {
        sourceBytesUnchanged: true,
        elapsedSeconds: Number(((performance.now() - start) / 1000).toFixed(2)),
        sourceMembers: preview.members,
        sourceMembersArchived: (
          store.db.prepare("SELECT COUNT(*) n FROM legacy_raw WHERE source_table='成員'").get() as {
            n: number;
          }
        ).n,
        sourceLoans: preview.loans,
        destinationMembers: store.members().length,
        destinationLoans: store.loans().length,
        unreturnedItems: store.loans().reduce((sum, loan) => sum + loan.outstanding, 0),
        report,
      },
      null,
      2,
    ),
  );
} finally {
  store.close();
  assert.equal(realpathSync(dirname(root)), realpathSync(tmpdir()));
  rmSync(root, { recursive: true, force: true });
}
