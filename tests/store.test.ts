import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, normalizeUid } from '../src/main/store';
import { parseCsv, csv, parseLegacyDate, importMembers } from '../src/main/transfer';

function fixture() {
  const store = new Store(':memory:');
  const admin = store.setup('管理員', 'test-password');
  const member = store.saveMember(admin.id, { studentNo: 'B11308001', name: '測試學生' });
  const tool = store.saveTool(admin.id, { name: '電鑽', category: '電動工具', total: 3 });
  return { store, admin, member, tool };
}
test('借出與部分歸還保持庫存一致，重複提交不重複計入', () => {
  const { store, admin, member, tool } = fixture();
  try {
    const request = {
      memberId: member,
      items: [{ toolId: tool, quantity: 2 }],
      requestId: 'checkout-1',
    };
    const loanId = store.checkout(admin.id, request);
    assert.equal(store.checkout(admin.id, request), loanId);
    assert.equal(store.loans().length, 1);
    assert.equal(store.tools()[0].available, 1);
    const item = store.loans()[0].items[0];
    store.returnItems(admin.id, {
      items: [{ itemId: item.id, quantity: 1 }],
      requestId: 'return-1',
    });
    store.returnItems(admin.id, {
      items: [{ itemId: item.id, quantity: 1 }],
      requestId: 'return-1',
    });
    assert.equal(store.tools()[0].available, 2);
    assert.equal(store.loans()[0].outstanding, 1);
    const firstReturn = store.loans()[0].items[0].returns;
    assert.equal(firstReturn.length, 1);
    assert.equal(firstReturn[0].quantity, 1);
    assert.equal(firstReturn[0].staffName, '管理員');
    assert.ok(Number.isFinite(Date.parse(firstReturn[0].returnedAt)));
    assert.throws(
      () =>
        store.returnItems(admin.id, {
          items: [{ itemId: item.id, quantity: 2 }],
          requestId: 'return-2',
        }),
      /超過/,
    );
    assert.equal(store.tools()[0].available, 2);
    store.returnItems(admin.id, {
      items: [{ itemId: item.id, quantity: 1 }],
      requestId: 'return-3',
    });
    assert.equal(store.tools()[0].available, 3);
    assert.deepEqual(
      store.loans()[0].items[0].returns.map((event) => event.quantity),
      [1, 1],
    );
  } finally {
    store.close();
  }
});
test('手動借用項目可歸還且不影響工具庫存，不能用同名項目繞過庫存', () => {
  const { store, admin, member } = fixture();
  try {
    const loanId = store.checkout(admin.id, {
      memberId: member,
      items: [],
      manualItems: [{ name: '課程工具組', quantity: 2 }],
      requestId: 'manual',
    });
    const loan = store.loans().find((loan) => loan.id === loanId)!;
    assert.equal(loan.items[0].toolId, null);
    assert.equal(loan.outstanding, 2);
    assert.equal(store.tools()[0].available, 3);
    store.returnItems(admin.id, {
      items: [{ itemId: loan.items[0].id, quantity: 2 }],
      requestId: 'manual-return',
    });
    assert.equal(store.tools()[0].available, 3);
    assert.throws(
      () =>
        store.checkout(admin.id, {
          memberId: member,
          items: [],
          manualItems: [{ name: '電鑽', quantity: 20 }],
          requestId: 'manual-bypass',
        }),
      /清單/,
    );
  } finally {
    store.close();
  }
});

test('同一工具合併檢查數量，庫存不足時整筆回復', () => {
  const { store, admin, member, tool } = fixture();
  try {
    assert.throws(
      () =>
        store.checkout(admin.id, {
          memberId: member,
          items: [
            { toolId: tool, quantity: 2 },
            { toolId: tool, quantity: 2 },
          ],
          requestId: 'too-many',
        }),
      /不足/,
    );
    assert.equal(store.loans().length, 0);
    assert.equal(store.tools()[0].available, 3);
    store.checkout(admin.id, {
      memberId: member,
      items: [{ toolId: tool, quantity: 2 }],
      requestId: 'valid',
    });
    assert.throws(
      () => store.saveTool(admin.id, { id: tool, name: '電鑽', category: '電動工具', total: 1 }),
      /不能少於/,
    );
  } finally {
    store.close();
  }
});
test('UID 保留前導零、限制長度，綁定衝突、停用與換卡可追蹤', () => {
  const { store, admin, member } = fixture();
  try {
    assert.equal(normalizeUid('00:01:ab:cd'), '0001ABCD');
    assert.throws(() => normalizeUid('123456789'), /UID/);
    store.bindCard(admin.id, member, '0001ABCD');
    assert.equal(store.resolveCard('00 01 ab cd')?.id, member);
    const other = store.saveMember(admin.id, { studentNo: 'B11308002', name: '第二位學生' });
    assert.throws(() => store.bindCard(admin.id, other, '0001ABCD'), /其他學生/);
    store.revokeCard(admin.id, '0001ABCD');
    assert.equal(store.resolveCard('0001ABCD'), null);
    store.bindCard(admin.id, other, '0001ABCD');
    assert.equal(store.resolveCard('0001ABCD')?.id, other);
    assert.equal(
      (store.auditRows() as { action: string }[]).filter((r) => r.action === 'card.bind').length,
      2,
    );
  } finally {
    store.close();
  }
});
test('助教可借還與綁卡，管理員權限及最後管理員限制在資料層執行', () => {
  const { store, admin } = fixture();
  try {
    const assistantId = store.saveStaff(admin.id, {
      name: '助教',
      password: 'assistant-password',
      role: 'assistant',
      enabled: true,
    });
    assert.equal(store.login('助教', 'assistant-password').id, assistantId);
    assert.throws(() => store.login('助教', 'wrong'), /不正確/);
    assert.throws(
      () => store.saveTool(assistantId, { name: '新工具', category: '一般', total: 1 }),
      /管理員/,
    );
    assert.throws(() => store.saveSettings(assistantId, { title: '改名' }), /管理員/);
    assert.throws(
      () =>
        store.saveStaff(admin.id, {
          id: admin.id,
          name: '管理員',
          role: 'assistant',
          enabled: true,
        }),
      /至少/,
    );
    assert.throws(() => store.setup('第二管理員', 'test-password'), /已完成/);
  } finally {
    store.close();
  }
});
test('CSV 支援引號換行與舊無標題檔，輸出防試算表公式執行', () => {
  assert.deepEqual(parseCsv('學號,姓名\r\nB001,"同學,甲"\r\nB002,"第二\n行"'), [
    ['學號', '姓名'],
    ['B001', '同學,甲'],
    ['B002', '第二\n行'],
  ]);
  assert.throws(() => parseCsv('"未結束'), /引號/);
  assert.match(csv([['=1+1', '一般文字']]), /"'=1\+1"/);
  const { store, admin } = fixture();
  try {
    const result = importMembers(store, admin.id, 'B123,測試同學,0900000000,1234567890\n');
    assert.equal(result.added, 1);
    assert.equal(store.members().find((m) => m.studentNo === 'B123')?.cards.length, 0);
  } finally {
    store.close();
  }
});
test('舊日期依臺灣時區解析，上午下午與日期合法性正確', () => {
  assert.equal(parseLegacyDate('2023/2/3 下午 11:25'), '2023-02-03T15:25:00.000Z');
  assert.equal(parseLegacyDate('2023/02/03 上午 12:05'), '2023-02-02T16:05:00.000Z');
  assert.equal(parseLegacyDate('2023/2/31 下午 1:00'), null);
  assert.equal(parseLegacyDate('未歸還'), null);
});
test('備份可重新開啟並保留卡片、設定與借還資料', async () => {
  const { store, admin, member, tool } = fixture();
  const root = mkdtempSync(join(tmpdir(), 'neo-backup-test-'));
  try {
    store.bindCard(admin.id, member, '04A1B2C3');
    store.checkout(admin.id, {
      memberId: member,
      items: [{ toolId: tool, quantity: 1 }],
      requestId: 'persist',
    });
    store.saveSettings(admin.id, { title: '測試工廠' });
    const path = join(root, 'backup.db');
    await store.backup(path);
    const restored = new Store(path);
    try {
      assert.equal(restored.resolveCard('04A1B2C3')?.studentNo, 'B11308001');
      assert.equal(restored.tools()[0].available, 2);
      assert.equal(restored.settings().title, '測試工廠');
    } finally {
      restored.close();
    }
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});
