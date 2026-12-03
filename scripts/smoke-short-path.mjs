import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';

assert.equal(process.platform, 'win32', '這項回歸檢查需要 Windows 與可用的 NTFS 短檔名');
const executable = resolve(process.argv[2] ?? 'release/win-unpacked/Tool Management Neo.exe');
// The path is passed through the environment inside a quoted FOR argument.
// No path text is interpolated into shell code and no filesystem changes are made.
const shortDirectory = execFileSync(
  join(process.env.SystemRoot ?? 'C:/Windows', 'System32/cmd.exe'),
  ['/d', '/u', '/v:off', '/c', 'for %I in ("%NEO_SHORT_PATH_PROBE%") do @echo "%~sI"'],
  {
    encoding: 'utf16le',
    windowsHide: true,
    windowsVerbatimArguments: true,
    env: { ...process.env, NEO_SHORT_PATH_PROBE: dirname(executable) },
  },
)
  .trim()
  .replace(/^"(.*)"$/, '$1');
assert.ok(shortDirectory.includes('~'), `短路徑不可用，尚未驗證此情境：${shortDirectory}`);
const result = spawnSync(
  process.execPath,
  [
    'scripts/smoke-package.mjs',
    join(shortDirectory, basename(executable)),
    ...process.argv.slice(3),
  ],
  { stdio: 'inherit', windowsHide: true },
);
if (result.error) throw result.error;
assert.equal(result.status, 0, '短路徑下的發布包啟動失敗');
