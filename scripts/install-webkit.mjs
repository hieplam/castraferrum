// postinstall, after `playwright install chromium`: installs WebKit for the phone project of the new UI (UI uplift, task U13),
// except on CI (CI is set), which runs Chromium only.
//
// `--check` (the first step of `bun run test:e2e`): starts WebKit once and installs nothing. The projects webkit-phone and
// iphone-lan need it. Playwright installs the browser but not the system libraries that it needs on Linux, because these need
// root. With one missing, this step exits 1 in a second and names the libraries and the command, before any test runs
// (issue 540). To run only other projects on such a machine: `bun --bun playwright test --project=chromium`.
import { execSync } from 'node:child_process';

/**
 * The environment of a WebKit that a test starts, made from `base`. A test browser must not talk to the accessibility bus of the
 * desktop session: after a restart of that session, a new page on Linux never answers or libatk-bridge crashes (issue 596).
 * NO_AT_BRIDGE turns the GTK bridge off. It does not stop WebKit itself from connecting, so the bus address also points nowhere.
 */
export function webkitEnv(base) {
  return { ...base, NO_AT_BRIDGE: '1', AT_SPI_BUS_ADDRESS: 'unix:path=/dev/null' };
}

/** Why WebKit does not start, as the text to print, or null when it starts. `launch` starts it. */
export async function webkitProblem(launch) {
  try {
    await (await launch()).close();
    return null;
  } catch (err) {
    const text = String(err?.message ?? err);
    const head = 'test:e2e: WebKit does not start on this machine, and the projects webkit-phone and iphone-lan need it. No test ran.';
    const apt = /apt-get install ([\s\S]*?)\n[\s║]*\n/.exec(text)?.[1];
    const names = apt?.split(/[\s\\║]+/).filter(Boolean) ?? [];
    if (names.length === 0) return `${head}\n${text}`;
    return `${head}\nMissing: ${names.join(' ')}\nInstall: sudo apt-get install ${names.join(' ')}`;
  }
}

async function check() {
  const { webkit } = await import('@playwright/test');
  const problem = await webkitProblem(() => webkit.launch({ env: webkitEnv(process.env) }));
  if (problem === null) return;
  console.error(problem);
  process.exitCode = 1;
}

if (import.meta.main) {
  if (process.argv.includes('--check')) await check();
  else if (process.env.CI) console.log('install-webkit: CI is set, WebKit skipped');
  else execSync('bun --bun playwright install webkit', { stdio: 'inherit' });
}
