import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Reader } from '../src/main/reader';
import { simulatorPort } from '../src/main/simulator-config';

const { Simulator } = createRequire(import.meta.url)('../tools/nfc-reader-simulator/simulator.cjs');
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('模擬讀卡機等待逾時');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
test('模擬模式只接受明確的本機埠與獨立資料目錄', () => {
  assert.equal(simulatorPort({}, 'C:/formal'), undefined);
  for (const value of ['', '0', '-1', '65536', 'example.com:43291'])
    assert.throws(() =>
      simulatorPort({ NEO_READER_SIMULATOR_PORT: value, NEO_DATA_DIR: 'C:/fixture' }, 'C:/formal'),
    );
  assert.throws(() => simulatorPort({ NEO_READER_SIMULATOR_PORT: '43291' }, 'C:/formal'), /獨立/);
  assert.throws(
    () =>
      simulatorPort({ NEO_READER_SIMULATOR_PORT: '43291', NEO_DATA_DIR: 'C:/formal' }, 'C:/formal'),
    /正式/,
  );
  assert.equal(
    simulatorPort({ NEO_READER_SIMULATOR_PORT: '43291', NEO_DATA_DIR: 'C:/fixture' }, 'C:/formal'),
    43291,
  );
});
test('真實本機串流經解析、分段、前導零、去重、錯誤、回覆與斷線重連，停止後不再重連', async () => {
  const simulator = new Simulator();
  const connection = await simulator.start(0, 0);
  const reader = new Reader({ simulatorPort: connection.streamPort, retryDelayMs: 40 });
  const scans: any[] = [];
  reader.on('scan', (event) => scans.push(event));
  try {
    await reader.start();
    await until(() => reader.state.ready);
    assert.equal(reader.state.connected, true);
    assert.equal(reader.state.simulated, true);
    simulator.command({ action: 'scan', uid: '0001ABCD', mode: 'split' });
    await until(() => scans.length === 1);
    assert.equal(scans[0].uid, '0001ABCD');
    simulator.command({ action: 'scan', uid: '0001ABCD', mode: 'duplicate' });
    simulator.command({ action: 'scan', uid: '04A1B2C3D4E5F6' });
    await until(() => scans.length === 2);
    assert.equal(scans[1].uid, '04A1B2C3D4E5F6');
    simulator.command({ action: 'malformed' });
    await until(() => reader.state.message.includes('無法辨識'));
    assert.equal(scans.length, 2);
    simulator.command({ action: 'overlong' });
    await until(() => reader.state.message.includes('過長'));
    simulator.command({ action: 'scan', uid: '00000000000000000001' });
    await until(() => scans.length === 3);
    reader.feedback(true);
    reader.feedback(false);
    await until(
      () => simulator.events.filter((event: any) => event.type === 'feedback').length === 2,
    );
    assert.deepEqual(
      simulator.events
        .filter((event: any) => event.type === 'feedback')
        .map((event: any) => event.value),
      ['BEEP:OK', 'BEEP:ERROR'],
    );
    simulator.command({ action: 'disconnect' });
    await until(() => !reader.state.connected);
    simulator.command({ action: 'reconnect' });
    await until(() => reader.state.ready);
    simulator.command({ action: 'scan', uid: '0001ABCD' });
    await until(() => scans.length === 4);
    reader.stop();
    await until(() => simulator.clients.size === 0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(reader.state.message, '讀卡機已停止');
    assert.equal(simulator.clients.size, 0);
  } finally {
    reader.stop();
    await simulator.close();
  }
});
test('模擬器控制只接受帶憑證的本機請求，GET 不會刷卡', async () => {
  const simulator = new Simulator();
  const connection = await simulator.start(0, 0);
  try {
    const base = new URL(connection.controlUrl);
    assert.equal((await fetch(base.origin)).status, 403);
    assert.equal(
      (await fetch(connection.controlUrl, { headers: { Origin: 'https://example.com' } })).status,
      403,
    );
    assert.equal((await fetch(connection.controlUrl)).status, 200);
    const command = new URL('/command', base);
    command.search = base.search;
    assert.equal((await fetch(command)).status, 404);
    assert.equal(
      (
        await fetch(command, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'disconnect' }),
        })
      ).status,
      200,
    );
    assert.equal(simulator.online, false);
  } finally {
    await simulator.close();
  }
});
