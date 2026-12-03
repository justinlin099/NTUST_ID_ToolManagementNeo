import { spawn } from 'node:child_process';
import {
  mkdtempSync,
  existsSync,
  readFileSync,
  rmSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const executable = resolve(process.argv[2] ?? 'release/win-unpacked/Tool Management Neo.exe');
assert.ok(existsSync(executable), `找不到待測程式：${executable}`);
const data = mkdtempSync(join(tmpdir(), 'neo-package-smoke-'));
const env = { ...process.env, NEO_TEST: '1', NEO_DEMO: '1', NEO_SMOKE: '1', NEO_DATA_DIR: data };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(executable, [], {
  cwd: dirname(executable),
  env,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (chunk) => (stderr += chunk.toString()));
const timeout = setTimeout(() => {
  child.kill();
}, 120000);
try {
  const code = await new Promise((done, fail) => {
    child.once('error', fail);
    child.once('exit', done);
  });
  assert.equal(code, 0, stderr || '程式未正常結束');
  const result = JSON.parse(readFileSync(join(data, 'smoke-result.json'), 'utf8'));
  assert.equal(result.heading, '工作台');
  assert.equal(result.bridge, true);
  assert.equal(result.visible, false);
  assert.equal(result.members, 3);
  assert.equal(result.loans, 2);
  assert.equal(result.networkBlocked, true);
  assert.equal(result.nativeBindingLoaded, true);
  const report = JSON.stringify(
    { executable, checkedAt: new Date().toISOString(), ...result },
    null,
    2,
  );
  if (process.argv[3]) {
    const output = resolve(process.argv[3]);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, report + '\n');
  }
  console.log(report);
} finally {
  clearTimeout(timeout);
  assert.equal(realpathSync(dirname(data)), realpathSync(tmpdir()));
  rmSync(data, { recursive: true, force: true });
}
