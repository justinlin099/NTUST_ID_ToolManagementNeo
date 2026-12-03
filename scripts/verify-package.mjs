import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import asar from '@electron/asar';

const root = resolve(process.argv[2] ?? 'release/win-unpacked');
const archive = join(root, 'resources/app.asar');
const archivePath = (path) => path.replaceAll('/', sep);
const files = asar
  .listPackage(archive)
  .map((path) => path.replaceAll('\\', '/').replace(/^\//, ''));
const forbidden = files.filter((path) =>
  /(^|\/)(?:\.env(?:\.|$)|\.local(?:\/|$)|test-results(?:\/|$)|legacy-inspection(?:\/|$))|\.(?:db|sqlite)(?:-(?:wal|shm))?$|ToolManagement\.exe$/i.test(
    path,
  ),
);
assert.deepEqual(forbidden, [], '發布包混入私有資料或本機測試檔案');
for (const name of [
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.md',
  'documentation/QUICKSTART.md',
]) {
  assert.ok(files.includes(name), `發布包缺少 ${name}`);
  assert.deepEqual(
    asar.extractFile(archive, archivePath(name)),
    readFileSync(name),
    `${name} 與目前來源不一致`,
  );
}
for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html'])
  assert.ok(existsSync(join(root, name)), `發布包缺少 ${name}`);

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const checked = [];
function compareBuild(directory, relative = 'dist') {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const source = join(directory, entry.name);
    const packaged = `${relative}/${entry.name}`;
    if (entry.isDirectory()) compareBuild(source, packaged);
    else {
      assert.ok(files.includes(packaged), `發布包缺少建置檔案 ${packaged}`);
      const hash = sha256(readFileSync(source));
      assert.equal(
        sha256(asar.extractFile(archive, archivePath(packaged))),
        hash,
        `${packaged} 與這次建置不一致`,
      );
      checked.push({ path: packaged, sha256: hash });
    }
  }
}
compareBuild('dist');
compareBuild('documentation', 'documentation');
const native =
  'node_modules/@serialport/bindings-cpp/prebuilds/win32-x64/@serialport+bindings-cpp.node';
assert.ok(asar.statFile(archive, archivePath(native)).unpacked, '序列埠原生模組必須獨立解包');
assert.ok(
  existsSync(join(root, 'resources/app.asar.unpacked', native)),
  '缺少 Windows x64 序列埠模組',
);
const sourcePackage = JSON.parse(readFileSync('package.json', 'utf8'));
const bundledPackage = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8'));
assert.equal(bundledPackage.version, sourcePackage.version);
const report = {
  checkedAt: new Date().toISOString(),
  root,
  version: bundledPackage.version,
  archiveEntryCount: files.length,
  privateDataPathsFound: forbidden.length,
  nativeModulePresent: true,
  licenseFilesPresent: true,
  matchedFiles: checked,
};
if (process.argv[3]) {
  const output = resolve(process.argv[3]);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
}
console.log(JSON.stringify(report, null, 2));
