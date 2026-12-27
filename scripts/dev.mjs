import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildElectron } from './build-electron.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function startDev() {
  await buildElectron();

  const viteServer = await createServer({
    configFile: path.join(rootDir, 'vite.config.ts'),
  });
  await viteServer.listen();
  const address = viteServer.resolvedUrls?.local?.[0] || 'http://localhost:5173/';
  console.log(`Vite dev server listening at ${address}`);

  const electronBinary = require('electron');
  const child = spawn(electronBinary, ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: address,
    },
  });

  child.on('exit', async (code) => {
    await viteServer.close();
    process.exit(code ?? 0);
  });

  const handleSignal = async () => {
    child.kill();
    await viteServer.close();
    process.exit(0);
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);
}

startDev().catch((err) => {
  console.error('Dev startup failed:', err);
  process.exit(1);
});
