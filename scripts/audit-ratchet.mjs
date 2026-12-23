// npm run audit:ratchet [-- --report <npm audit --json file>]
// Counts the critical, high and moderate vulnerabilities of `npm audit` and fails when a count is above its limit in
// scripts/ratchets.json (`audit`). The count changes with the lockfile and with the advisories that the registry knows,
// so it needs the network: CI runs it as its own job, not as a part of `npm run verify`.
// --report reads a saved report and asks nobody.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LEVELS = [
  ['critical', 'maxCritical'],
  ['high', 'maxHigh'],
  ['moderate', 'maxModerate'],
];

export function checkAudit(limits, report) {
  const counts = report.metadata?.vulnerabilities;
  if (!counts) return { ok: false, lines: [`audit: npm audit gave no counts: ${report.error?.summary || report.message || 'unknown reason'}`] };
  const levels = LEVELS.filter(([level]) => level !== 'moderate' || limits.maxModerate !== undefined);
  return {
    ok: levels.every(([level, max]) => counts[level] <= limits[max]),
    lines: levels.map(([level, max]) => `audit ${level}: ${counts[level]} (max ${limits[max]})`),
  };
}

/** `npm audit` exits 1 when it finds something, so the report is read from a failed run too. */
function npmAudit() {
  try {
    return execSync('npm audit --json', { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  } catch (err) {
    return err.stdout;
  }
}

function main() {
  const { values } = parseArgs({ options: { report: { type: 'string' } } });
  const { audit } = JSON.parse(readFileSync(new URL('./ratchets.json', import.meta.url), 'utf8'));
  const r = checkAudit(audit, JSON.parse(values.report ? readFileSync(values.report, 'utf8') : npmAudit()));
  console.log(r.lines.join('\n'));
  console.log(r.ok ? 'audit ratchet: ok' : 'audit ratchet: failed (`npm audit` names each advisory)');
  process.exitCode = r.ok ? 0 : 1;
}

if (import.meta.main) main();
