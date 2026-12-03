import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import Database from '../src/main/sqlite';
import { Store } from '../src/main/store';
import { importLegacy, importMembers, previewLegacy } from '../src/main/transfer';

function legacyFixture(path: string) {
  const db = new Database(path);
  db.exec(`CREATE TABLE 成員 (學號 TEXT,姓名 TEXT,電話 TEXT,卡號 TEXT);
    INSERT INTO 成員 VALUES ('B001','舊同學','0900000000','12345678');
    CREATE TABLE 借還記錄 (學號卡號 TEXT,姓名 TEXT,借用工具 TEXT,借審核助教 TEXT,還審核助教 TEXT,借出時間 TEXT,歸還時間 TEXT,電話 TEXT);
    INSERT INTO 借還記錄 VALUES ('12345678','借用當時姓名','電鑽*2','舊助教','舊助教','2023/2/3 下午 9:40','2023/2/3 下午 11:25','0900000000');
    CREATE TABLE 貴重工具 (工具名稱 TEXT); INSERT INTO 貴重工具 VALUES ('電鑽');
    CREATE TABLE 速填工具 (工具名稱 TEXT); INSERT INTO 速填工具 VALUES ('電鑽');
    CREATE TABLE 助教 (姓名 TEXT,密碼 TEXT,學生證 TEXT); INSERT INTO 助教 VALUES ('舊助教','PLAINTEXT-SECRET','999');`);
  return db;
}

test('舊資料移轉保留借還與當時姓名，不猜測卡號或庫存，來源位元組不變', () => {
  const root = mkdtempSync(join(tmpdir(), 'neo-legacy-test-'));
  const sourcePath = join(root, 'Tools.db');
  legacyFixture(sourcePath).close();
  const before = createHash('sha256').update(readFileSync(sourcePath)).digest('hex');
  const store = new Store(':memory:');
  const admin = store.setup('管理員', 'test-password');
  try {
    assert.equal(previewLegacy(sourcePath).loans, 1);
    const report = importLegacy(store, admin.id, sourcePath);
    assert.equal(report.membersAdded, 1);
    assert.equal(report.loansAdded, 1);
    assert.equal(report.toolsAdded, 1);
    assert.equal(store.members()[0].studentNo, 'B001');
    assert.equal(store.members()[0].cards.length, 0);
    const loan = store.loans()[0];
    assert.equal(loan.memberName, '借用當時姓名');
    assert.equal(loan.outstanding, 0);
    assert.equal(loan.items[0].quantity, 2);
    assert.equal(loan.items[0].returned, 2);
    assert.equal(loan.items[0].toolId, null);
    assert.equal(loan.borrowedAt, '2023-02-03T13:40:00.000Z');
    const tool = store.tools()[0];
    assert.equal(tool.total, 0);
    assert.equal(tool.enabled, 0);
    assert.equal(tool.valuable, 1);
    assert.equal(tool.quick, 1);
    assert.equal(store.staff().length, 1);
    assert.equal(
      (
        store.db.prepare("SELECT COUNT(*) n FROM legacy_raw WHERE source_table='助教'").get() as {
          n: number;
        }
      ).n,
      0,
    );
    assert.throws(() => importLegacy(store, admin.id, sourcePath), /已經匯入/);
    assert.equal(createHash('sha256').update(readFileSync(sourcePath)).digest('hex'), before);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('舊卡號與別人的學號衝突時不誤認，複合工具原文不錯拆數量', () => {
  const root = mkdtempSync(join(tmpdir(), 'neo-ambiguous-test-'));
  const path = join(root, 'Tools.db');
  const source = legacyFixture(path);
  source.exec(
    `INSERT INTO 成員 VALUES ('12345678','另一位學生','','ABCDEF00'); UPDATE 借還記錄 SET 借用工具='工具甲*1、工具乙*2',歸還時間='尚未歸還';`,
  );
  source.close();
  const store = new Store(':memory:');
  const admin = store.setup('管理員', 'test-password');
  try {
    const report = importLegacy(store, admin.id, path);
    const loan = store.loans()[0];
    assert.equal(store.members().find((member) => member.id === loan.memberId)?.enabled, 0);
    assert.equal(loan.items[0].toolName, '工具甲*1、工具乙*2');
    assert.equal(loan.items[0].quantity, 1);
    assert.equal(report.unparsedQuantities, 1);
    assert.ok(report.warnings.some((warning) => warning.includes('歧義')));
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('匯入缺少的欄位不會清空現有電話或系級，同檔重複學號可正確更新', () => {
  const store = new Store(':memory:');
  const admin = store.setup('管理員', 'test-password');
  try {
    store.saveMember(admin.id, {
      studentNo: 'B001',
      name: '同學',
      phone: '0912345678',
      department: '設計系',
    });
    const result = importMembers(
      store,
      admin.id,
      '學號,姓名\nB001,新姓名\nB002,新增\nB002,再更新\n',
    );
    assert.equal(result.added, 1);
    assert.equal(result.updated, 2);
    const existing = store.members().find((member) => member.studentNo === 'B001')!;
    assert.equal(existing.phone, '0912345678');
    assert.equal(existing.department, '設計系');
    assert.equal(store.members().find((member) => member.studentNo === 'B002')?.name, '再更新');
  } finally {
    store.close();
  }
});
