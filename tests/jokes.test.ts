import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/main/store';

test('成功頁笑話預設關閉，設定與舊版內容限管理員維護，載入不自行啟用', () => {
  const store = new Store(':memory:');
  try {
    const admin = store.setup('管理員', 'test-password');
    const assistant = store.saveStaff(admin.id, {
      name: '助教',
      password: 'test-password',
      role: 'assistant',
      enabled: true,
    });
    assert.equal(store.settings().showSuccessJokes, 'false');
    assert.deepEqual(JSON.parse(store.settings().successJokes), []);
    assert.deepEqual(store.legacyJokes(admin.id), []);
    assert.throws(() => store.saveSettings(assistant, { showSuccessJokes: 'true' }));
    assert.throws(() => store.legacyJokes(assistant));
    store.db.exec('CREATE TABLE legacy_raw (source_table TEXT,raw_json TEXT)');
    store.db
      .prepare('INSERT INTO legacy_raw VALUES(?,?)')
      .run('笑話', JSON.stringify({ 內容: '第一行\n第二行' }));
    store.db
      .prepare('INSERT INTO legacy_raw VALUES(?,?)')
      .run('成員', JSON.stringify({ 內容: '不應載入' }));
    assert.deepEqual(store.legacyJokes(admin.id), ['第一行\n第二行']);
    assert.equal(store.settings().showSuccessJokes, 'false');
    store.saveSettings(admin.id, {
      successJokes: store.legacyJokes(admin.id),
      showSuccessJokes: 'true',
    });
    assert.equal(store.settings().showSuccessJokes, 'true');
    assert.deepEqual(JSON.parse(store.settings().successJokes), ['第一行\n第二行']);
    assert.throws(() =>
      store.saveSettings(admin.id, { showSuccessJokes: 'true', successJokes: ['x'.repeat(2001)] }),
    );
    assert.deepEqual(JSON.parse(store.settings().successJokes), ['第一行\n第二行']);
    store.saveSettings(admin.id, { showSuccessJokes: 'false' });
    assert.deepEqual(JSON.parse(store.settings().successJokes), ['第一行\n第二行']);
  } finally {
    store.close();
  }
});
