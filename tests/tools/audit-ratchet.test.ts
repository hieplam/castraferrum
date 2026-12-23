import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkAudit } from '../../scripts/audit-ratchet.mjs';
import { compareRatchets } from '../../scripts/ratchets.mjs';

const SCRIPT = fileURLToPath(new URL('../../scripts/audit-ratchet.mjs', import.meta.url));
const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const limits = { maxCritical: 0, maxHigh: 0 };
// The part of `npm audit --json` that the ratchet reads.
const report = (critical: number, high: number, moderate = 0) => ({ metadata: { vulnerabilities: { info: 0, low: 0, moderate, high, critical } } });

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

  it('a report without counts fails, so an unreachable registry never passes', () => {
    const r = checkAudit(limits, { error: { summary: 'request to the registry failed' } });
    expect(r.ok).toBe(false);
    expect(r.lines.join()).toContain('request to the registry failed');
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
    expect(JSON.parse(read('package.json')).scripts['audit:ratchet']).toBe('node scripts/audit-ratchet.mjs');
    expect(read('.github/workflows/ci.yml')).toContain('run: npm run audit:ratchet');
  });
});
