import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

export async function buildElectron() {
  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/main/index.ts')],
      outfile: path.join(rootDir, 'dist-electron/main/index.mjs'),
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      sourcemap: true,
      packages: 'external',
      alias: {
        '@shared': path.join(rootDir, 'src/shared'),
      },
    }),
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/main/workers/removebg.worker.ts')],
      outfile: path.join(rootDir, 'dist-electron/workers/removebg.worker.mjs'),
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      sourcemap: true,
      packages: 'external',
      alias: {
        '@shared': path.join(rootDir, 'src/shared'),
      },
    }),
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/preload/index.ts')],
      outfile: path.join(rootDir, 'dist-electron/preload/index.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      sourcemap: true,
      external: ['electron'],
      alias: {
        '@shared': path.join(rootDir, 'src/shared'),
      },
    }),
  ]);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  buildElectron()
    .then(() => {
      console.log('Built Electron main, worker & preload bundles.');
    })
    .catch((err) => {
      console.error('Failed to build Electron bundles:', err);
      process.exit(1);
    });
}
