// Measures what another per-pixel threshold of the visual comparison would find (issue 551). Run the visual project
// first; this reads the pictures and regions of that run (reports/compare/ds) and compares them again per threshold:
//
//   npx playwright test --project=visual
//   node --import tsx scripts/visual-threshold.mts [threshold ...]
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compareRegions, MAX_RATIO, PIXEL_THRESHOLD, type RegionResult } from '../tests/visual/pixel-diff.ts';

type Shot = { id: string; theme: string; regions: RegionResult[] };

const out = join(resolve(import.meta.dirname, '..', process.env.LOOPS_COMPARE_OUT ?? 'reports/compare'), 'ds');
const shots = readdirSync(join(out, 'results'))
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(join(out, 'results', f), 'utf8')) as Shot[]);
const thresholds = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [PIXEL_THRESHOLD, 0.07, 0.05, 0.03, 0.02, 0.01, 0];
const scratch = mkdtempSync(join(tmpdir(), 'lc-visual-threshold-'));

console.log(`${shots.length} picture pairs, limit ${MAX_RATIO * 100} % per region`);
console.log('threshold | worst region | regions over the limit | worst region is');
for (const threshold of thresholds) {
  let worst = { ratio: 0, where: '-' };
  let over = 0;
  for (const s of shots) {
    const file = `${s.id}-${s.theme}.png`;
    for (const r of compareRegions(join(out, 'reference', file), join(out, 'shots', file), s.regions, join(scratch, 'diff.png'), threshold)) {
      if (r.ratio > MAX_RATIO) over++;
      if (r.ratio > worst.ratio) worst = { ratio: r.ratio, where: `${s.id}-${s.theme} · ${r.name} (${r.mismatched}/${r.pixels} px)` };
    }
  }
  console.log(`${threshold} | ${(worst.ratio * 100).toFixed(3)} % | ${over} | ${worst.where}`);
}
rmSync(scratch, { recursive: true, force: true });
