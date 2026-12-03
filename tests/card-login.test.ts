import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/main/store';
import { StaffCardLogin } from '../src/main/card-login';
import { validateRequest } from '../src/shared/contracts';

test('管理刷卡登入須先進入登入流程，僅接受當次讀卡憑證且不能重用', () => {
  const store = new Store(':memory:');
  const admin = store.setup('管理員', 'card-login-password');
  try {
    const assistant = store.saveStaff(admin.id, {
      name: '值班助教',
      password: 'assistant-password',
      role: 'assistant',
      enabled: true,
    });
    store.bindStaffCard(admin.id, assistant, '01020304');
    const login = new StaffCardLogin(() => store);
    assert.equal(login.scanned('01020304'), null);
    assert.throws(
      () =>
        validateRequest('login.card.complete', {
          uid: '01020304',
          challengeId: 'fake',
          token: 'fake',
        }),
      /格式/,
    );
    const unscanned = login.begin();
    assert.throws(() => login.complete(unscanned, '01020304'), /失效/);
    const challengeId = login.begin();
    assert.match(login.scanned('00010203')!.error!, /不是已啟用/);
    const proof = login.scanned('01020304')!;
    assert.equal(proof.name, '值班助教');
    assert.equal(proof.challengeId, challengeId);
    const staff = login.complete(challengeId, proof.token!);
    assert.equal(staff.id, assistant);
    assert.equal(staff.role, 'assistant');
    assert.throws(() => login.complete(challengeId, proof.token!), /失效/);
    assert.equal(store.auditRows().filter((row) => row.action === 'login').length, 1);
  } finally {
    store.close();
  }
});

test('管理登入讀卡逾時、取消、停卡及換綁不能繼續使用，舊畫面取消不影響新挑戰', () => {
  const store = new Store(':memory:');
  const admin = store.setup('管理員', 'card-login-password');
  let clock = 0;
  const login = new StaffCardLogin(
    () => store,
    () => clock,
  );
  try {
    const assistant = store.saveStaff(admin.id, {
      name: '值班助教',
      password: 'assistant-password',
      role: 'assistant',
      enabled: true,
    });
    store.bindStaffCard(admin.id, assistant, '01020304');
    let challengeId = login.begin();
    let proof = login.scanned('01020304')!;
    clock += 30001;
    assert.throws(() => login.complete(challengeId, proof.token!), /失效/);
    challengeId = login.begin();
    clock += 60001;
    assert.match(login.scanned('01020304')!.error!, /逾時/);
    const old = login.begin();
    challengeId = login.begin();
    login.cancel(old);
    proof = login.scanned('01020304')!;
    login.cancel(challengeId);
    assert.throws(() => login.complete(challengeId, proof.token!), /失效/);
    challengeId = login.begin();
    proof = login.scanned('01020304')!;
    store.revokeStaffCard(admin.id, '01020304');
    assert.throws(() => login.complete(challengeId, proof.token!), /停用/);
    store.bindStaffCard(admin.id, assistant, '01020304');
    challengeId = login.begin();
    proof = login.scanned('01020304')!;
    store.revokeStaffCard(admin.id, '01020304');
    store.bindStaffCard(admin.id, admin.id, '01020304');
    assert.throws(() => login.complete(challengeId, proof.token!), /變更/);
  } finally {
    store.close();
  }
});
