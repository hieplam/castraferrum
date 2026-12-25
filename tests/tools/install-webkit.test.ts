import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { webkitProblem } from '../../scripts/install-webkit.mjs';

// The text of Playwright 1.64.1 on Ubuntu 26.04 with no WebKit system library (issue 540).
// source: the literal output of `bun run test:e2e` on that machine.
const MISSING = `browserType.launch:
╔══════════════════════════════════════════════════════╗
║ Host system is missing dependencies to run browsers. ║
║ Please install them with the following command:      ║
║                                                      ║
║     sudo bun --bun playwright install-deps                 ║
║                                                      ║
║ Alternatively, use apt:                              ║
║     sudo apt-get install libevent-2.1-7t64\\          ║
║         libflite1\\                                   ║
║         libavif16\\                                   ║
║         libmanette-0.2-0\\                            ║
║         gstreamer1.0-libav                           ║
║                                                      ║
║ <3 Playwright Team                                   ║
╚══════════════════════════════════════════════════════╝`;

const fails = (message: string) => () => Promise.reject(new Error(message));

describe('the WebKit check of bun run test:e2e', () => {
  it('names each missing library and the command that installs them', async () => {
    const problem = await webkitProblem(fails(MISSING));
    expect(problem).toContain('Missing: libevent-2.1-7t64 libflite1 libavif16 libmanette-0.2-0 gstreamer1.0-libav'); // source: the output above
    expect(problem).toContain('Install: sudo apt-get install libevent-2.1-7t64 libflite1 libavif16 libmanette-0.2-0 gstreamer1.0-libav'); // source: the output above
  });

  it('shows the whole error of another failure, and hides nothing', async () => {
    const problem = await webkitProblem(fails("browserType.launch: Executable doesn't exist at /x/pw_run.sh"));
    expect(problem).toContain("Executable doesn't exist at /x/pw_run.sh"); // source: the message above
    expect(problem).not.toContain('Missing:');
  });

  it('closes the browser that starts and reports no problem', async () => {
    let closed = 0;
    expect(await webkitProblem(() => Promise.resolve({ close: () => Promise.resolve(void closed++) }))).toBeNull();
    expect(closed).toBe(1);
  });

  it('bun run test:e2e runs the check before Playwright', () => {
    const { scripts } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
    expect(scripts['test:e2e']).toBe('bun scripts/install-webkit.mjs --check && bun --bun playwright test'); // source: issue 540, "fails with the name of the missing tool"
  });
});
