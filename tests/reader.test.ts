import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Reader } from '../src/main/reader';
test('序列資料可分段接收，Ready 與 UID 分開處理並過濾短時間重複', () => {
  const reader = new Reader(),
    events: any[] = [];
  reader.on('scan', (event) => events.push(event));
  reader.feed('STATUS:Re');
  reader.feed('ady\r\n0001');
  reader.feed('ABCD\r\n0001ABCD\n');
  assert.equal(reader.state.ready, true);
  assert.equal(events.length, 1);
  assert.equal(events[0].uid, '0001ABCD');
  reader.feed('04A1B2C3D4E5F6\n');
  assert.equal(events.length, 2);
});
test('錯誤資料與過長輸入不會產生刷卡事件，後續正常資料可恢復', () => {
  const reader = new Reader(),
    events: any[] = [];
  reader.on('scan', (e) => events.push(e));
  reader.feed('garbage\n!@#$%^\n1234567890\nSTATUS:Other\n');
  assert.equal(events.length, 0);
  reader.feed('A'.repeat(5000));
  reader.feed('04A1B2C3\n');
  assert.equal(events.length, 1);
});

test('停止讀卡後，先前尚未完成的裝置查詢失敗不會覆寫停止狀態', async () => {
  const reader = new Reader();
  let fail!: (error: Error) => void;
  reader.ports = () =>
    new Promise((_, reject) => {
      fail = reject;
    });
  const starting = reader.start();
  reader.stop();
  fail(new Error('old enumeration failed'));
  await starting;
  assert.equal(reader.state.message, '讀卡機已停止');
  assert.equal(reader.state.connected, false);
});

test('切換序列埠後，舊裝置查詢失敗不會覆寫新連線的等待狀態', async () => {
  const reader = new Reader();
  let fail!: (error: Error) => void;
  reader.ports = () =>
    new Promise((_, reject) => {
      fail = reject;
    });
  const previous = reader.start('COM3');
  reader.ports = async () => [];
  try {
    await reader.start('COM7');
    assert.equal(reader.state.message, '等待讀卡機連接');
    fail(new Error('old enumeration failed'));
    await previous;
    assert.equal(reader.state.message, '等待讀卡機連接');
    assert.equal(reader.state.connected, false);
  } finally {
    reader.stop();
  }
});
