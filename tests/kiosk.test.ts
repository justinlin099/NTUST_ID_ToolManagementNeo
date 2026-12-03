import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/main/store';
import { Kiosk } from '../src/main/kiosk';

test('學生先選工具，助教最後確認；限制目前學生、停用人員及重複請求', () => {
  const store = new Store(':memory:');
  try {
    const staff = store.setup('值班助教', 'test-password');
    const a = store.saveMember(staff.id, { studentNo: 'B11510001', name: '測試甲' });
    const b = store.saveMember(staff.id, { studentNo: 'M11510002', name: '測試乙' });
    const tool = store.saveTool(staff.id, { name: '電鑽', category: '工具', total: 4 });
    const kiosk = new Kiosk(store);
    const input = {
      reviewerId: staff.id,
      items: [{ toolId: tool, quantity: 2 }],
      requestId: 'kiosk-loan',
    };
    assert.throws(() => kiosk.checkout(input), /學號|學生證/);
    assert.equal(kiosk.identify({ studentNo: ' b11510001 ' }).id, a);
    assert.throws(() => kiosk.checkout({ ...input, reviewerId: 'unknown' }), /登入/);
    assert.equal(store.loans().length, 0);
    const loan = kiosk.checkout(input);
    assert.equal(kiosk.checkout(input), loan);
    assert.equal(store.loans().length, 1);
    assert.equal(store.loans()[0].staffName, staff.name);
    const itemId = store.loans()[0].items[0].id;
    kiosk.identify({ studentNo: 'M11510002' });
    assert.equal(kiosk.member()?.id, b);
    assert.throws(
      () =>
        kiosk.returnItems({
          reviewerId: staff.id,
          items: [{ itemId, quantity: 1 }],
          requestId: 'other-student',
        }),
      /目前學生/,
    );
    kiosk.identify({ studentNo: 'B11510001' });
    kiosk.returnItems({
      reviewerId: staff.id,
      items: [{ itemId, quantity: 1 }],
      requestId: 'partial',
    });
    assert.equal(store.loans()[0].outstanding, 1);
    assert.equal(store.tools()[0].available, 3);
    assert.ok(
      store.auditRows().some((r: any) => r.actor === 'kiosk' && r.action === 'kiosk.return'),
    );
    assert.throws(() => kiosk.identify({ studentNo: 'missing' }), /找不到/);
    assert.equal(kiosk.member(), null);
  } finally {
    store.close();
  }
});

test('首次刷卡或學號查無資料後由助教確認建檔；只綁剛刷且核對過的卡', () => {
  const store = new Store(':memory:');
  try {
    const staff = store.setup('值班助教', 'test-password');
    const kiosk = new Kiosk(store);
    const input = {
      studentNo: 'M11510001',
      name: '新同學',
      phone: '0900000000',
      reviewerId: staff.id,
      bindPendingCard: true,
    };
    assert.throws(() => kiosk.register(input), /重新刷卡/);
    assert.equal(store.members().length, 0);
    const scanToken = kiosk.scanned('00010203');
    assert.throws(() => kiosk.identify({ studentNo: input.studentNo }), /找不到/);
    const member = kiosk.register({ ...input, scanToken });
    assert.equal(store.resolveCard('00010203')?.id, member.id);
    assert.throws(
      () => kiosk.register({ ...input, name: '不可覆寫', bindPendingCard: false }),
      /學號已存在/,
    );
    assert.equal(store.members()[0].name, '新同學');
    const secondToken = kiosk.scanned('04A1B2C3');
    assert.throws(() => kiosk.bindPendingCard(staff.id, secondToken), /查詢/);
    kiosk.identify({ studentNo: 'M11510001' });
    assert.throws(() => kiosk.bindPendingCard(staff.id, scanToken), /卡片已變更/);
    kiosk.bindPendingCard(staff.id, secondToken);
    assert.equal(store.resolveCard('04A1B2C3')?.id, member.id);
    const cancelledToken = kiosk.scanned('AABBCCDD');
    kiosk.identify({ studentNo: 'M11510001' });
    kiosk.dismissCard();
    assert.throws(() => kiosk.bindPendingCard(staff.id, cancelledToken), /查詢|重新刷卡/);
    assert.equal(store.resolveCard('AABBCCDD'), null);
  } finally {
    store.close();
  }
});

test('最後確認必須驗證帳密或當次助教卡，拒絕變更內容與重用憑證', () => {
  const store = new Store(':memory:');
  try {
    const admin = store.setup('管理員', 'test-password');
    const member = store.saveMember(admin.id, { studentNo: 'B11510002', name: '測試學生' });
    const tool = store.saveTool(admin.id, { name: '電鑽', category: '工具', total: 3 });
    store.bindStaffCard(admin.id, admin.id, 'A1B2C3D4');
    const kiosk = new Kiosk(store);
    kiosk.identify({ studentNo: 'B11510002' });
    assert.equal(kiosk.approveCard('A1B2C3D4'), null);
    const draft = {
      items: [{ toolId: tool, quantity: 1 }],
      manualItems: [],
      requestId: 'verified',
    };
    const reviewId = kiosk.prepareReview('checkout', draft);
    assert.throws(
      () =>
        kiosk.authorizeReview('checkout', draft, reviewId, {
          kind: 'account',
          name: admin.name,
          password: 'incorrect',
        }),
      /帳號或密碼/,
    );
    assert.equal(store.loans().length, 0);
    assert.throws(
      () =>
        kiosk.authorizeReview(
          'checkout',
          { ...draft, items: [{ toolId: tool, quantity: 2 }] },
          reviewId,
          { kind: 'account', name: admin.name, password: 'test-password' },
        ),
      /內容已變更/,
    );
    const card = kiosk.approveCard('A1B2C3D4')!;
    assert.ok(card.token);
    store.revokeStaffCard(admin.id, 'A1B2C3D4');
    assert.throws(
      () =>
        kiosk.authorizeReview('checkout', draft, reviewId, { kind: 'card', token: card.token! }),
      /失效/,
    );
    const replacement = store.saveStaff(admin.id, {
      name: '換綁助教',
      password: 'replacement-password',
      role: 'assistant',
      enabled: true,
    });
    store.bindStaffCard(admin.id, replacement, 'A1B2C3D4');
    assert.throws(
      () =>
        kiosk.authorizeReview('checkout', draft, reviewId, { kind: 'card', token: card.token! }),
      /失效/,
    );
    const staff = kiosk.authorizeReview('checkout', draft, reviewId, {
      kind: 'account',
      name: admin.name,
      password: 'test-password',
    });
    kiosk.checkout({ ...draft, reviewerId: staff.id });
    kiosk.finishReview();
    assert.equal(store.loans()[0].memberId, member);
    assert.throws(
      () =>
        kiosk.authorizeReview('checkout', draft, reviewId, {
          kind: 'account',
          name: admin.name,
          password: 'test-password',
        }),
      /內容已變更/,
    );
  } finally {
    store.close();
  }
});

test('助教刷卡確認不覆蓋待綁學生卡；非管理員不可管理助教卡', () => {
  const store = new Store(':memory:');
  try {
    const admin = store.setup('管理員', 'test-password');
    const assistant = store.saveStaff(admin.id, {
      name: '助教',
      password: 'test-assistant',
      role: 'assistant',
      enabled: true,
    });
    assert.throws(() => store.bindStaffCard(assistant, assistant, 'A1B2C3D4'), /管理員/);
    store.bindStaffCard(admin.id, assistant, 'A1B2C3D4');
    const kiosk = new Kiosk(store);
    const scanToken = kiosk.scanned('00010203');
    const draft = {
      studentNo: 'M11510003',
      name: '新學生',
      phone: '',
      bindPendingCard: true,
      scanToken,
    };
    const reviewId = kiosk.prepareReview('register', draft);
    const card = kiosk.approveCard('A1B2C3D4')!;
    const reviewer = kiosk.authorizeReview('register', draft, reviewId, {
      kind: 'card',
      token: card.token!,
    });
    const member = kiosk.register({ ...draft, reviewerId: reviewer.id });
    assert.equal(store.resolveCard('00010203')?.id, member.id);
    assert.equal(store.resolveStaffCard('A1B2C3D4')?.id, assistant);
  } finally {
    store.close();
  }
});
