// bun scripts/package-release.mjs: writes the files of a GitHub release to dist/release (ADR 0010). Run `bun run build` first.
//   castraferrum.tgz  what `castra` runs: the server, the finished UI and the lock file; the packages come from the lock file
//   castra.mjs, install.sh  the first install
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCES = ['server', 'shared', 'mcp', 'pg-init', 'package.json', 'bun.lock', 'bunfig.toml', 'compose.yml', '.env.example', 'README.md', 'scripts/castra.mjs'];

function run(program, args) {
  const r = spawnSync(program, args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${program} ${args[0]} failed: ${r.stderr || r.error?.message}`);
  return r.stdout;
}

/** The files of the repository that go into the package: only what git knows, so no .env and no local file. */
export const packageFiles = () => run('git', ['ls-files', '-z', '--', ...SOURCES]).split('\0').filter((f) => f && !/\.test\.tsx?$/.test(f));

function main() {
  if (!existsSync(join(ROOT, 'dist/web/index.html'))) throw new Error('dist/web is missing: run `bun run build` first');
  const out = join(ROOT, 'dist/release');
  const stage = mkdtempSync(join(tmpdir(), 'castraferrum-package-'));
  try {
    for (const file of packageFiles()) {
      mkdirSync(dirname(join(stage, file)), { recursive: true });
      copyFileSync(join(ROOT, file), join(stage, file));
    }
    cpSync(join(ROOT, 'dist/web'), join(stage, 'dist/web'), { recursive: true });
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    run('tar', ['-czf', join(out, 'castraferrum.tgz'), '-C', stage, '.']);
    for (const name of ['castra.mjs', 'install.sh']) copyFileSync(join(ROOT, 'scripts', name), join(out, name));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  console.log(`package: ${out}`);
}

if (import.meta.main) main();
