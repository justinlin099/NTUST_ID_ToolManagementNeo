import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Store } from '../src/main/store';
import { Kiosk } from '../src/main/kiosk';
import { Reader } from '../src/main/reader';
import { importLegacy, previewLegacy } from '../src/main/transfer';

// Reads the supplied legacy database; all simulated card bindings live in a disposable copy.
// Never log names, student numbers, phone numbers, legacy UIDs or raw records.
const [source, reportPath] = process.argv.slice(2);
if (!source)
  throw new Error(
    'Usage: node --import tsx scripts/verify-legacy-card-link.mts <Tools.db> [summary.json]',
  );
const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const originalHash = sha(readFileSync(source));
const root = mkdtempSync(join(tmpdir(), 'neo-legacy-card-link-'));
const store = new Store(':memory:');
const { Simulator } = createRequire(import.meta.url)('../tools/nfc-reader-simulator/simulator.cjs');
const simulator = new Simulator();
let reader: Reader | undefined;
const before = performance.now();
try {
  const admin = store.setup('移轉綁卡驗證管理員', 'disposable-card-link-verification');
  const preview = previewLegacy(source);
  const migration = importLegacy(store, admin.id, source);
  const members = store.members();
  const eligible = members.filter((member) => member.enabled);
  assert.ok(eligible.length > 0, '來源沒有可用學生，不能視為綁卡驗證通過');
  const unchangedTables = ['members', 'loans', 'loan_items', 'returns', 'legacy_raw'];
  const tableHash = (table: string) =>
    sha(JSON.stringify(store.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));
  const initial = Object.fromEntries(unchangedTables.map((table) => [table, tableHash(table)]));
  store.bindStaffCard(admin.id, admin.id, 'F0F0F0F0');
  const connection = await simulator.start(0, 0);
  reader = new Reader({ simulatorPort: connection.streamPort });
  const ready = once(reader, 'status', { signal: AbortSignal.timeout(10000) });
  await reader.start();
  await ready;
  while (!reader.state.ready) await once(reader, 'status', { signal: AbortSignal.timeout(10000) });
  const scan = async (uid: string) => {
    const event = once(reader!, 'scan', { signal: AbortSignal.timeout(10000) });
    simulator.command({ action: 'scan', uid });
    return (await event)[0] as { uid: string };
  };
  const kiosk = new Kiosk(store);
  for (let index = 0; index < eligible.length; index++) {
    const member = eligible[index];
    const uid = (index + 1).toString(16).toUpperCase().padStart(8, '0');
    kiosk.reset();
    const studentScan = await scan(uid);
    assert.ok(studentScan.uid === uid, 'UID 的前導零應完整保留');
    const scanToken = kiosk.scanned(studentScan.uid);
    assert.ok(
      kiosk.identify({ studentNo: member.studentNo }).id === member.id,
      '應辨識為匯入的原學生',
    );
    const draft = { scanToken };
    const reviewId = kiosk.prepareReview('card.bind', draft);
    const staffScan = await scan('F0F0F0F0');
    const proof = kiosk.approveCard(staffScan.uid);
    assert.ok(proof?.token, '助教卡應能產生確認憑證');
    const reviewer = kiosk.authorizeReview('card.bind', draft, reviewId, {
      kind: 'card',
      token: proof.token,
    });
    kiosk.bindPendingCard(reviewer.id, scanToken);
    kiosk.finishReview();
    kiosk.reset();
    const linked = await scan(uid);
    assert.ok(
      kiosk.identify({ uid: linked.uid }).id === member.id,
      '刷卡必須回到同一個匯入學生，不能建立另一帳號',
    );
    if ((index + 1) % 50 === 0)
      console.log(`Verified imported student bindings: ${index + 1}/${eligible.length}`);
  }
  for (const table of unchangedTables)
    assert.equal(tableHash(table), initial[table], `${table} 在綁卡前後必須保持相同`);
  assert.equal(store.members().length, members.length, '綁卡不能增加學生');
  const backup = join(root, 'backup.db');
  await store.backup(backup);
  const restored = new Store(backup);
  try {
    for (let index = 0; index < eligible.length; index++) {
      const uid = (index + 1).toString(16).toUpperCase().padStart(8, '0');
      assert.ok(restored.resolveCard(uid)?.id === eligible[index].id, '備份重開後仍須對應相同學生');
    }
    assert.equal(restored.loans().length, preview.loans);
    assert.equal(restored.db.pragma('quick_check')[0].quick_check, 'ok');
    assert.equal(restored.db.pragma('foreign_key_check').length, 0);
  } finally {
    restored.close();
  }
  assert.equal(sha(readFileSync(source)), originalHash, '來源不得修改');
  const result = {
    checkedAt: new Date().toISOString(),
    realLegacySource: true,
    sourceSHA256: originalHash,
    sourceBytesUnchanged: true,
    sourceMembers: preview.members,
    sourceLoans: preview.loans,
    importedMembers: members.length,
    enabledImportedStudents: eligible.length,
    disabledHistoricalIdentities: members.length - eligible.length,
    linkedAndScannedBackToSameIdentity: eligible.length,
    transport: 'real loopback TCP stream through Reader and Kiosk',
    staffApproval: 'scanned synthetic staff card with content-bound proof',
    simulatedUidsOnly: true,
    legacyStoredCardNumbersAutomaticallyActivated: false,
    legacyUnverifiedCardRows: migration.unverifiedCards,
    membersAndHistoricalRecordsUnchanged: true,
    backupReopenAllBindingsVerified: true,
    integrity: 'ok',
    foreignKeyErrors: 0,
    physicalCardsTested: false,
    elapsedSeconds: Number(((performance.now() - before) / 1000).toFixed(2)),
  };
  if (reportPath) writeFileSync(reportPath, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
} finally {
  reader?.stop();
  await simulator.close();
  store.close();
  assert.equal(realpathSync(dirname(root)), realpathSync(tmpdir()));
  rmSync(root, { recursive: true, force: true });
}
