import { createRequire } from 'node:module';
import { readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = JSON.parse(readFileSync('package.json', 'utf8'));
const visited = new Set();
const sections = [];
function collect(name, from) {
  const req = createRequire(join(from, 'package.json'));
  let entry;
  try {
    entry = req.resolve(`${name}/package.json`);
  } catch {
    entry = req.resolve(name);
  }
  let folder = dirname(entry),
    pkg;
  while (true) {
    const path = join(folder, 'package.json');
    if (existsSync(path)) {
      const value = JSON.parse(readFileSync(path, 'utf8'));
      if (value.name === name) {
        pkg = value;
        break;
      }
    }
    const parent = dirname(folder);
    if (parent === folder) throw new Error(`Cannot locate license for ${name}`);
    folder = parent;
  }
  const key = `${name}@${pkg.version}`;
  if (visited.has(key)) return;
  visited.add(key);
  const licenseFiles = readdirSync(folder).filter((file) =>
    /^(licen[sc]e|copying|notice)(\.|$)/i.test(file),
  );
  const license = licenseFiles
    .map(
      (file) =>
        `### ${file}\n\n\`\`\`text\n${readFileSync(join(folder, file), 'utf8').trim()}\n\`\`\``,
    )
    .join('\n\n');
  sections.push(
    `## ${key}\n\nLicense: ${typeof pkg.license === 'string' ? pkg.license : JSON.stringify(pkg.license)}\n\n${license || 'See the upstream package for the full license text.'}`,
  );
  if (name !== 'electron')
    for (const dependency of Object.keys(pkg.dependencies ?? {})) collect(dependency, folder);
}
for (const name of [...Object.keys(root.dependencies), 'electron']) collect(name, resolve('.'));
writeFileSync(
  'THIRD_PARTY_NOTICES.md',
  `# Third-party notices\n\nGenerated from the installed, lockfile-resolved runtime packages. Tool Management Neo source is GPL-3.0-only. Component licenses below remain applicable. Electron's Chromium notices are also shipped with the Electron runtime.\n\n${sections.sort().join('\n\n')}\n`,
);
console.log(`Wrote notices for ${visited.size} runtime components.`);
