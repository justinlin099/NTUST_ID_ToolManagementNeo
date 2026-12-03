import { build } from 'esbuild';
await build({
  entryPoints: { index: 'src/main/index.ts', preload: 'src/main/preload.ts' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outdir: 'dist/main',
  outExtension: { '.js': '.cjs' },
  external: ['electron', 'serialport'],
});
