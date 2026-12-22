// postinstall, after `playwright install chromium`: installs WebKit for the phone project of the new UI (UI uplift, task U13),
// except on CI (CI is set), which runs Chromium only.
//
// `--check` (the first step of `npm run test:e2e`): starts WebKit once and installs nothing. The projects webkit-phone and
// iphone-lan need it. Playwright installs the browser but not the system libraries that it needs on Linux, because these need
// root. With one missing, this step exits 1 in a second and names the libraries and the command, before any test runs
// (issue 540). To run only other projects on such a machine: `npx playwright test --project=chromium`.
import { execSync } from 'node:child_process';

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
  const problem = await webkitProblem(() => webkit.launch());
  if (problem === null) return;
  console.error(problem);
  process.exitCode = 1;
}

if (import.meta.main) {
  if (process.argv.includes('--check')) await check();
  else if (process.env.CI) console.log('install-webkit: CI is set, WebKit skipped');
  else execSync('npx playwright install webkit', { stdio: 'inherit' });
}
