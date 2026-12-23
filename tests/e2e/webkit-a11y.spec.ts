// A WebKit of the tests never talks to the accessibility bus of the desktop session (issue 596). The bus here is a socket of this
// test, so the desktop of the machine stays as it is.
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, webkit } from '@playwright/test';
import { webkitEnv } from '../../scripts/install-webkit.mjs';

/** How often a WebKit started with `env` connects to the bus while it opens a page. */
async function busConnections(env: (desktop: NodeJS.ProcessEnv) => NodeJS.ProcessEnv): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), 'lc-a11y-bus-'));
  const path = join(dir, 'bus');
  const sockets: net.Socket[] = [];
  const bus = net.createServer((socket) => sockets.push(socket));
  await new Promise<void>((resolve) => bus.listen(path, resolve));
  try {
    const browser = await webkit.launch({ env: env({ ...process.env, NO_AT_BRIDGE: undefined, AT_SPI_BUS_ADDRESS: `unix:path=${path}` }) as Record<string, string> });
    try {
      await (await browser.newPage()).setContent('<button>x</button>');
    } finally {
      await browser.close();
    }
    return sockets.length;
  } finally {
    for (const socket of sockets) socket.destroy();
    bus.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('no WebKit of the tests talks to the accessibility bus of the desktop', async () => {
  const projects = test.info().config.projects.filter((p) => p.name === 'webkit-phone' || p.name === 'iphone-lan');
  expect(projects).toHaveLength(2);
  for (const project of projects) expect(project.use.launchOptions?.env, project.name).toMatchObject(webkitEnv({}));

  // The bus is a Unix socket and only the WebKit of Linux uses it.
  if (process.platform !== 'linux') return;
  // Without the settings WebKit does connect, so a zero below is not a blind probe.
  expect(await busConnections((desktop) => desktop)).toBeGreaterThan(0); // source: run on WebKit 27.2, issue 596
  expect(await busConnections(webkitEnv)).toBe(0); // source: issue 596, "do not depend on the accessibility bus"
});
