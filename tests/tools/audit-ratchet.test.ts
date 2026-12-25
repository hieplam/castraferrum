import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkAudit, readReport } from '../../scripts/audit-ratchet.mjs';
import { compareRatchets } from '../../scripts/ratchets.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/audit-ratchet.mjs', import.meta.url));
const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const limits = { maxCritical: 0, maxHigh: 0 };
// The shape of `bun audit --json`: the advisories of each package. A clean report is `{}`.
const report = (critical: number, high: number, moderate = 0) => {
  const found = Object.entries({ critical, high, moderate }).filter(([, n]) => n > 0);
  return Object.fromEntries(found.map(([severity, n]) => [`${severity}-package`, Array.from({ length: n }, (_, id) => ({ id, severity }))]));
};

/** Runs the script on a saved report, so the test reaches no registry. */
function run(saved: unknown) {
  const file = join(mkdtempSync(join(tmpdir(), 'audit-ratchet-')), 'audit.json');
  writeFileSync(file, JSON.stringify(saved));
  return spawnSync(process.execPath, [SCRIPT, '--report', file], { encoding: 'utf8' });
}

describe('audit ratchet', () => {
  it('without a moderate limit, moderate advisories alone pass', () => {
    expect(checkAudit(limits, report(0, 0, 4))).toEqual({ ok: true, lines: ['audit critical: 0 (max 0)', 'audit high: 0 (max 0)'] });
  });

  it('one critical or one high advisory fails', () => {
    expect(checkAudit(limits, report(1, 0)).ok).toBe(false);
    expect(checkAudit(limits, report(0, 1)).ok).toBe(false);
  });

  it('a moderate advisory fails at the limit zero', () => {
    const r = checkAudit({ ...limits, maxModerate: 0 }, report(0, 0, 1));
    expect(r.ok).toBe(false);
    expect(r.lines).toContain('audit moderate: 1 (max 0)');
  });

  it('an unreachable registry never passes', () => {
    // The literal output of Bun 1.5.0 with a registry that refuses the connection: nothing on stdout, exit 1.
    const stderr = 'error: POST http://127.0.0.1:9/-/npm/v1/security/advisories/bulk - ConnectionRefused';
    for (const stdout of ['', '{}']) {
      const r = checkAudit(limits, readReport({ status: 1, stdout, stderr }));
      expect(r.ok).toBe(false);
      expect(r.lines.join()).toContain('ConnectionRefused');
    }
  });

  it('a run that found something exits 1 and still counts; a clean run is an empty object', () => {
    expect(checkAudit(limits, readReport({ status: 1, stdout: JSON.stringify(report(0, 3)), stderr: '' })).lines).toContain('audit high: 3 (max 0)');
    expect(checkAudit(limits, readReport({ status: 0, stdout: '{}', stderr: '' })).ok).toBe(true);
  });

  it('a severity that the ratchet does not know, or another shape, fails', () => {
    expect(checkAudit(limits, { x: [{ severity: 'severe' }] }).ok).toBe(false);
    for (const other of [null, [], 'text', { x: {} }]) expect(checkAudit(limits, other).ok).toBe(false);
  });

  it('the command exits 1 above the limit and 0 at it', () => {
    const above = run(report(2, 2, 11));
    expect(above.stdout).toContain('audit critical: 2 (max 0)');
    expect(above.stdout).toContain('audit high: 2 (max 0)');
    expect(above.status).toBe(1);
    expect(run(report(0, 0, 0)).status).toBe(0);
    expect(run(report(0, 0, 1)).status).toBe(1);
  });

  it('the committed limits are zero, may not be raised, and CI runs the command', () => {
    const config = JSON.parse(read('scripts/ratchets.json'));
    expect(config.audit).toEqual({ ...limits, maxModerate: 0 });
    expect(compareRatchets(config, { ...config, audit: { ...config.audit, maxHigh: 1 } }).join()).toContain('audit.maxHigh');
    expect(compareRatchets(config, { ...config, audit: { ...config.audit, maxModerate: 1 } }).join()).toContain('audit.maxModerate');
    expect(compareRatchets(config, { ...config, audit: undefined }).join()).toContain('audit');
    expect(JSON.parse(read('package.json')).scripts['audit:ratchet']).toBe('bun scripts/audit-ratchet.mjs');
    expect(read('.github/workflows/ci.yml')).toContain('run: bun run audit:ratchet');
  });
});
