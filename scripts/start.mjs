// bun start [flags]: builds the UI from this checkout, then runs the server in this same process, so the page is never older than the
// code. `--help` builds nothing. The installed command `castra` runs server/main.ts itself: a release holds a finished build.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
if (!process.argv.includes('--help')) {
  // `--bun` counts for this child only: the console must not have a `node` that is Bun on its PATH (bunfig.toml).
  const build = spawnSync(process.execPath, ['--bun', 'node_modules/vite/bin/vite.js', 'build', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' });
  if (build.status !== 0) {
    console.error('The UI build failed, so the console did not start. After a pull, run `bun ci` first.');
    process.exit(1);
  }
}
await import('../server/main.ts');
