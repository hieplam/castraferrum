// bun run audit:ratchet [--report <bun audit --json file>]
// Counts the critical, high and moderate vulnerabilities of `bun audit` and fails when a count is above its limit in
// scripts/ratchets.json (`audit`). The count changes with the lockfile and with the advisories that the registry knows,
// so it needs the network: CI runs it as its own job, not as a part of `bun run verify`.
// --report reads a saved report and asks nobody.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LEVELS = [
  ['critical', 'maxCritical'],
  ['high', 'maxHigh'],
  ['moderate', 'maxModerate'],
];
const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];

/** The advisories of a report, `{ "<package>": [{ severity, ... }] }`, or null when it is not a report. A clean one is `{}`. */
function advisories(report) {
  if (typeof report !== 'object' || report === null || Array.isArray(report)) return null;
  const lists = Object.values(report);
  if (!lists.every(Array.isArray)) return null;
  const all = lists.flat();
  return all.every((a) => SEVERITIES.includes(a?.severity)) ? all : null;
}

export function checkAudit(limits, report) {
  const found = advisories(report);
  if (!found) return { ok: false, lines: [`audit: bun audit gave no report: ${JSON.stringify(report)?.slice(0, 200)}`] };
  const count = (level) => found.filter((a) => a.severity === level).length;
  const levels = LEVELS.filter(([level]) => level !== 'moderate' || limits.maxModerate !== undefined);
  return {
    ok: levels.every(([level, max]) => count(level) <= limits[max]),
    lines: levels.map(([level, max]) => `audit ${level}: ${count(level)} (max ${limits[max]})`),
  };
}

/**
 * The report in the output of `bun audit --json`. It exits 1 when it finds something, so a failed run counts too, but `{}` counts
 * only from a run that ended well: an unreachable registry must never look like a clean one.
 */
export function readReport({ status, stdout, stderr }) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    return { error: (stderr || stdout || 'no output').trim() };
  }
  if (status !== 0 && Object.keys(report ?? {}).length === 0) return { error: (stderr || `exit ${status}`).trim() };
  return report;
}

function main() {
  const { values } = parseArgs({ options: { report: { type: 'string' } } });
  const { audit } = JSON.parse(readFileSync(new URL('./ratchets.json', import.meta.url), 'utf8'));
  const report = values.report
    ? JSON.parse(readFileSync(values.report, 'utf8'))
    : readReport(spawnSync(process.execPath, ['audit', '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
  const r = checkAudit(audit, report);
  console.log(r.lines.join('\n'));
  console.log(r.ok ? 'audit ratchet: ok' : 'audit ratchet: failed (`bun audit` names each advisory)');
  process.exitCode = r.ok ? 0 : 1;
}

if (import.meta.main) main();
