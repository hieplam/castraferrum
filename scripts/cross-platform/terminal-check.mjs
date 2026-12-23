// Opens the session of an ended run in each real terminal app of this machine and checks what ran in the window (issue 563; the method
// is the one of "OT8" in docs/plans/2026-10-22-open-in-terminal-evidence.md). IT OPENS REAL WINDOWS: it is for the hosted runners of
// .github/workflows/cross-platform.yml. On your own machine use `--apps custom`, whose launcher has no window on macOS and Linux.
//
//   node --import tsx scripts/cross-platform/terminal-check.mjs [--apps cmd,custom] [--launcher <line>]
//
// 1. A console in test mode makes one ended Claude run with the fake Claude, in a folder whose name holds a space. Its loop is stopped.
// 2. A second console starts on the same database without test mode and without LOOPS_TERMINAL_LAUNCHER: the real launcher.
// 3. For each app that GET /api/settings/terminal calls found, and for each command of `commandsOf`: POST /api/runs/:id/terminal. The
//    command starts proof.mjs, which writes a proof file.
// Both consoles listen on 127.0.0.1. No real Claude runs. Everything goes to reports/cross-platform/terminal*.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { databaseUrl, loadDotEnv } from '../../server/config.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = join(ROOT, 'reports', 'cross-platform', 'terminal');
const PROOF = fileURLToPath(new URL('proof.mjs', import.meta.url));
const PROOF_LIMIT_MS = 30_000;

/**
 * The launcher of the app Custom. Windows gets mintty, the terminal of Git for Windows: like the terminals that Custom is for, it is a
 * program with a window of its own. Elsewhere the shell has no window and no terminal device.
 */
export const customLauncher = (platform) =>
  platform === 'win32'
    ? '"C:\\Program Files\\Git\\usr\\bin\\mintty.exe" -e powershell.exe -NoExit -Command "{command}"'
    : 'bash -c "{command}; sleep 5"';

/** The commands of one app: the plain one, one with a double quote, one with a semicolon, and two commands in one line. */
export function commandsOf(app, node, proof, fileOf) {
  const start = (name) => `${node} ${proof} ${fileOf(name)} {sessionId}`;
  const cases = [
    { name: 'plain', command: start('plain'), text: [] },
    { name: 'quote', command: `${start('quote')} "two words"`, text: ['two words'] },
    { name: 'semicolon', command: `${start('semicolon')} "one;two"`, text: ['one;two'] },
  ];
  // cmd has no ; between commands.
  if (app !== 'cmd') cases.push({ name: 'two-commands', command: `${node} --version; ${start('two-commands')} second`, text: ['second'] });
  return cases;
}

/**
 * Says whether one open did what goal G1 of the spec promises. `ok: null` = not provable here: macOS lets the console control the app only
 * after a person allows it. It answered that at once (automationDenied, spec D8), or its question was still open when the limit of 10
 * seconds came (`asked`: the log of the system says that it asked).
 */
export function judge({ app, status, body, proof, shellStays, asked = false }, want) {
  if (status !== 200) {
    const { code, message, details } = body?.error ?? {};
    const text = `${status} ${code}${details?.reason ? `, reason ${details.reason}` : ''}: ${message}`;
    const failed = status === 502 && code === 'TERMINAL_FAILED';
    if (failed && details?.reason === 'automationDenied') return { ok: null, text };
    if (failed && details?.reason === 'timeout' && asked) return { ok: null, text: `${text}. macOS asked a person to allow the control of the app, and a runner has no person` };
    return { ok: false, text };
  }
  if (proof === null) return { ok: false, text: `200, and no proof file after ${PROOF_LIMIT_MS / 1000} s` };
  const wrong = [];
  if (proof.folder !== want.folder) wrong.push(`folder ${proof.folder}, not ${want.folder}`);
  if (proof.sessionId !== want.sessionId) wrong.push(`session id ${proof.sessionId}, not ${want.sessionId}`);
  if (JSON.stringify(proof.text) !== JSON.stringify(want.text)) wrong.push(`arguments ${JSON.stringify(proof.text)}, not ${JSON.stringify(want.text)}`);
  // The launcher of Custom is the choice of the user, so only the apps of the list promise a window that stays.
  if (app !== 'custom') {
    if (!proof.terminal.stdin || !proof.terminal.stdout) wrong.push('no terminal device: there is no window');
    if (!shellStays) wrong.push('the shell ended with the command: the window does not stay');
  }
  return wrong.length === 0 ? { ok: true, text: '200, folder and session id are those of the run' } : { ok: false, text: `200, but ${wrong.join('; ')}` };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Starts a console on 127.0.0.1 and a port that the system picks. */
async function startConsole(url, extra) {
  // Empty, not deleted: the server reads a .env, and a value from there must not come back.
  const off = Object.fromEntries(
    ['LOOPS_TERMINAL_LAUNCHER', 'LOOPS_TEST_MODE', 'LOOPS_MOCK_EXECUTOR', 'LOOPS_REMOTE', 'LOOPS_PUBLIC_URL', 'LOOPS_CLOUDFLARE', 'LOOPS_CLOUDFLARED', 'LOOPS_NOTIFY_WEBHOOK'].map((n) => [n, '']),
  );
  const env = { ...process.env, ...off, LOOPS_HOST: '127.0.0.1', LOOPS_PORT: '0', DATABASE_URL: url, ...extra };
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const logs = [];
  child.stdout.on('data', (b) => logs.push(String(b)));
  child.stderr.on('data', (b) => logs.push(String(b)));
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const port = await Promise.race([
    new Promise((resolve) => child.on('message', (msg) => msg?.type === 'listening' && resolve(msg.port))),
    exited.then((code) => Promise.reject(new Error(`the console ended at startup (exit ${code}):\n${logs.join('')}`))),
    sleep(60_000, undefined, { ref: false }).then(() => Promise.reject(new Error(`the console did not start within 60 s:\n${logs.join('')}`))),
  ]);
  return {
    pid: child.pid,
    logs,
    async api(method, path, body) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
    async stop() {
      if (child.exitCode !== null) return;
      child.send({ type: 'shutdown' });
      const timer = setTimeout(() => child.kill(), 15_000);
      await exited;
      clearTimeout(timer);
    },
  };
}

async function need(answer, status, what) {
  const { status: got, body } = await answer;
  if (got !== status) throw new Error(`${what}: ${got} ${JSON.stringify(body)}`);
  return body;
}

/** One ended run of a stopped loop, made in test mode with the fake Claude. */
async function seedRun(url, folder) {
  const console1 = await startConsole(url, { LOOPS_TEST_MODE: '1' });
  try {
    await need(console1.api('POST', '/api/__test/reset'), 204, 'reset');
    const repo = await need(console1.api('POST', '/api/repos', { path: folder, name: 'terminal check' }), 201, 'repo');
    const loop = await need(
      console1.api('POST', '/api/loops', {
        repoId: repo.id,
        name: 'Terminal check',
        prompt: 'go',
        cron: '0 0 1 1 *',
        timezone: 'UTC',
        timeoutSec: null,
        executor: { kind: 'claude', config: { model: 'haiku', effort: 'low' } },
      }),
      201,
      'loop',
    );
    await need(console1.api('POST', `/api/loops/${loop.id}/start`), 200, 'start');
    for (const end = Date.now() + 30_000; ; await sleep(200)) {
      const run = (await need(console1.api('GET', `/api/loops/${loop.id}/runs`), 200, 'runs')).items[0];
      if (run?.status === 'succeeded' && run.sessionId) {
        // The next console has the real Claude executor, so the loop must not start a run there.
        await need(console1.api('POST', `/api/loops/${loop.id}/stop`), 200, 'stop');
        return run;
      }
      if (Date.now() > end) throw new Error(`the run did not end: ${JSON.stringify(run)}\n${console1.logs.join('')}`);
    }
  } finally {
    await console1.stop();
  }
}

/** A picture of the screen, when the runner has one. It is extra evidence and never decides a result. */
function takePicture(file) {
  const windows = `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`;
  try {
    if (process.platform === 'win32') execFileSync('powershell.exe', ['-NoProfile', '-Command', windows], { stdio: 'pipe', timeout: 30_000 });
    else if (process.platform === 'darwin') execFileSync('screencapture', ['-x', file], { stdio: 'pipe', timeout: 30_000 });
    return existsSync(file) ? 'taken' : 'none';
  } catch (err) {
    return `none: ${String(err.stderr || err.message).trim().split('\n')[0]}`;
  }
}

/**
 * The lines of the privacy log of macOS that say that it asks a person about the control of an app: a request for Apple events whose stored
 * answer is 1 (unknown). 0 is a refusal and 2 a permission, and then macOS answers at once.
 */
export const questionsIn = (log) => log.split('\n').filter((line) => /Handling access request: kTCCServiceAppleEvents:.*\bauthValue: 1\b/.test(line));

/** The questions since `since`. `log show` leaves out the level info unless it is asked for. Every line about this permission goes to `file`. */
function automationQuestions(since, file) {
  if (process.platform !== 'darwin') return [];
  const args = ['show', '--info', '--debug', '--style', 'compact', '--start', `@${Math.floor(since / 1000)}`, '--predicate', 'subsystem == "com.apple.TCC" AND eventMessage CONTAINS "kTCCServiceAppleEvents"'];
  try {
    const text = execFileSync('log', args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024 });
    writeFileSync(file, text);
    return questionsIn(text);
  } catch (err) {
    writeFileSync(file, String(err.stderr || err.message));
    return [];
  }
}

async function ensureDatabase(url) {
  const target = new URL(url);
  const name = target.pathname.slice(1);
  target.pathname = '/postgres';
  const client = new pg.Client({ connectionString: target.toString(), connectionTimeoutMillis: 3000 });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount === 0) await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
}

async function main() {
  const { values } = parseArgs({ options: { apps: { type: 'string' }, launcher: { type: 'string' } } });
  loadDotEnv();
  const url = new URL(databaseUrl(process.env, 'test'));
  url.pathname = url.pathname.replace(/_test$/, '_terminal_test');
  if (!url.pathname.endsWith('_terminal_test')) throw new Error('the test database must have a name that ends in _test');
  await ensureDatabase(url.toString());
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  for (const path of [process.execPath, PROOF, OUT]) if (/\s/.test(path)) throw new Error(`the commands of this check cannot hold a path with a space: ${path}`);

  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'lc-fake-claude-terminal check ')));
  const run = await seedRun(url.toString(), folder);
  const real = await startConsole(url.toString(), {});
  const rows = [];
  // macOS asks once and keeps the question open, so a later open of the same app counts on the same question.
  const since = Date.now();
  try {
    const settings = await need(real.api('GET', '/api/settings/terminal'), 200, 'settings');
    writeFileSync(join(OUT, 'settings.json'), JSON.stringify(settings, null, 2));
    const only = values.apps?.split(',');
    for (const app of settings.apps) {
      if (only && !only.includes(app.id)) continue;
      if (!app.found) {
        rows.push({ app: app.label, name: '', ok: null, text: 'not on this machine, so not provable here' });
        continue;
      }
      for (const { name, command, text } of commandsOf(app.id, process.execPath, PROOF, (n) => join(OUT, `${app.id}-${n}.json`))) {
        const launcher = app.id === 'custom' ? (values.launcher ?? customLauncher(process.platform)) : '';
        await need(real.api('PUT', '/api/settings/terminal', { app: app.id, command, launcher }), 200, `settings for ${app.id}`);
        const answer = await real.api('POST', `/api/runs/${run.id}/terminal`);
        const file = join(OUT, `${app.id}-${name}.json`);
        for (const end = Date.now() + PROOF_LIMIT_MS; answer.status === 200 && !existsSync(file) && Date.now() < end; ) await sleep(200);
        const proof = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
        if (proof) await sleep(2_000); // a shell that does not stay is gone by then
        const shellStays = proof !== null && alive(proof.shellPid);
        const picture = takePicture(join(OUT, `${app.id}-${name}.png`));
        // The shell of the window that this check opened. A launcher can start the command with no shell between; then the parent is the console.
        if (shellStays && proof.shellPid !== real.pid && proof.shellPid !== process.pid && proof.shellPid > 1) process.kill(proof.shellPid);
        const questions = answer.status === 200 ? [] : automationQuestions(since, join(OUT, 'privacy.log'));
        const verdict = judge({ app: app.id, ...answer, proof, shellStays, asked: questions.length > 0 }, { folder, sessionId: run.sessionId, text });
        rows.push({ app: app.label, name, ...verdict });
        appendFileSync(join(OUT, 'opens.jsonl'), `${JSON.stringify({ app: app.id, name, command, launcher, answer, proof, shellStays, questions, picture, verdict })}\n`);
        console.log(`${verdict.ok === false ? 'FAIL' : verdict.ok ? 'ok  ' : 'n/a '} ${app.id} ${name}: ${verdict.text} (picture ${picture})`);
      }
    }
  } finally {
    await real.stop();
    writeFileSync(join(OUT, 'console.log'), real.logs.join(''));
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
  const text = [
    `## Open in terminal with the real launcher: ${process.platform}`,
    '',
    `Run ${run.id}, session ${run.sessionId}`,
    '',
    '| App | Command | Result | What happened |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.app} | ${r.name} | ${r.ok === false ? '**FAIL**' : r.ok ? 'pass' : 'not proven'} | ${r.text.replaceAll('|', '\\|').replace(/\s+/g, ' ')} |`),
    '',
  ].join('\n');
  writeFileSync(join(OUT, 'terminal.md'), text);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exitCode = rows.some((r) => r.ok === false) || rows.length === 0 ? 1 : 0;
}

if (import.meta.main) await main();
