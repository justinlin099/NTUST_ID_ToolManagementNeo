import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateRequest } from '../src/shared/contracts';

test('IPC 拒絕型別混淆與夾帶的操作人員／角色', () => {
  assert.throws(
    () => validateRequest('member.save', { studentNo: 'B001', name: '同學', enabled: 'false' }),
    /資料格式/,
  );
  assert.throws(
    () => validateRequest('member.save', { studentNo: 'B001', name: '同學', actorId: 'admin' }),
    /資料格式/,
  );
  assert.throws(
    () =>
      validateRequest('loan.checkout', {
        memberId: 'student',
        items: [{ toolId: 'tool', quantity: 1.2 }],
        requestId: 'req',
      }),
    /資料格式/,
  );
  assert.throws(() => validateRequest('settings.save', { readerBaud: 'invalid' }), /資料格式/);
});
test('圖塊只允許明確功能與網址，拒絕腳本、可執行動作及重複編號', () => {
  const tile = {
    id: 'tile',
    title: '圖塊',
    subtitle: '',
    kind: 'url',
    target: 'https://example.com/form',
    icon: 'tool',
    color: 'mint',
    enabled: true,
    order: 0,
  };
  assert.doesNotThrow(() => validateRequest('settings.save', { tiles: [tile] }));
  assert.throws(
    () => validateRequest('settings.save', { tiles: [{ ...tile, target: 'javascript:alert(1)' }] }),
    /資料格式/,
  );
  assert.throws(
    () =>
      validateRequest('settings.save', { tiles: [{ ...tile, kind: 'internal', target: 'shell' }] }),
    /資料格式/,
  );
  assert.throws(() => validateRequest('settings.save', { tiles: [tile, tile] }), /重複/);
});

test('學生建檔與綁定只接受助教確認，不接受偽造 UID、角色或現有資料編號', () => {
  assert.throws(
    () =>
      validateRequest('kiosk.register', {
        studentNo: 'B11510001',
        name: '測試',
        reviewerId: 'staff',
        bindPendingCard: true,
        uid: 'AABBCCDD',
      }),
    /資料格式/,
  );
  assert.throws(
    () =>
      validateRequest('kiosk.register', {
        studentNo: 'B11510001',
        name: '測試',
        reviewerId: 'staff',
        bindPendingCard: false,
        id: 'existing',
      }),
    /資料格式/,
  );
  assert.throws(
    () => validateRequest('kiosk.card.bind', { reviewerId: 'staff', uid: 'AABBCCDD' }),
    /資料格式/,
  );
  assert.throws(
    () =>
      validateRequest('kiosk.checkout', {
        reviewerId: 'staff',
        memberId: 'other',
        items: [],
        requestId: 'request',
      }),
    /資料格式/,
  );
});
