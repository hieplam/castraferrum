// bun run design:states — checks that the design preview has every state, each with a light and a dark shot.
// N = number of table rows of design/ds/STATES.md (first cell shaped `id`). A row passes when:
//   - the id is in design/ds/preview/states.js (the preview page can draw it), and
//   - design/ds/preview/shots/<id>-light.png + <id>-dark.png exist and are real PNGs (≥ 10 KB).
// Also checked both ways: an id in states.js that is not in STATES.md → error. Two files are build output of
// `bun run design:shots` (git-ignored) and must match their sources byte for byte when present:
// design/ds/preview/messages.js ← shared/i18n/en.ts + vi.ts (UI texts) and design/ds/preview/schedule.js ←
// shared/domain/schedule.ts (schedule descriptions, warnings, cron errors, next runs — one source with the real code, the
// preview never writes schedule sentences). When one is missing, a note says to run `bun run design:shots`.
// Prints "states with shots: k/N" + what is missing; anything missing → exit 1.
// Options: --design <folder> (default design/ds/), --i18n <folder> (default shared/i18n/), --no-shots (only the state
// list both ways and the build output; prints "states: k/N (shots not checked)").
// The guard of the live reference (issue 546): the visual tests draw the approved preview in the same run and compare the app with
// it, so the sources of the preview are the reference. Their hash (previewHash) must be the one of the last line
// "- **Preview sources:** `sha256:<hash>`" of design/APPROVED.md. When they differ, this script exits 1, and so does each visual test.
// To change a source: add an entry to design/APPROVED.md (what changed, who approved it) with a new line; never edit an old line.
// checkDrawn() is the dry-run check of `bun run design:shots --dry`: required test ids, unknown classes, inline styles.
// compressPng() is the lossless re-encode of `bun run design:shots --compress`.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import { hasColourLiteral } from './design-tokens.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DEFAULT_DESIGN = join(ROOT, 'design', 'ds');
export const DEFAULT_I18N = join(ROOT, 'shared', 'i18n');
export const APPROVED = join(ROOT, 'design', 'APPROVED.md');
export const THEMES = ['light', 'dark'];
/** The files of design/ds/ that decide how a state of the preview looks. The two generated files count too (previewHash). */
export const PREVIEW_SOURCES = ['tokens.css', 'components.css', 'fonts.css', 'preview/app.html', 'preview/data.js', 'preview/states.js', 'preview/preview.js'];
export const GENERATED = ['messages.js', 'schedule.js'];
const MIN_PNG_BYTES = 10 * 1024;
const LENGTH = /(^|[^\w.-])-?(\d+\.?\d*|\.\d+)(px|rem|em)\b/;
const PNG_SIG = '89504e470d0a1a0a';
const readText = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);

/** State ids = first cell of every table row of STATES.md shaped `| \`list-empty\` | …`. */
export function readStateIds(md) {
  return [...md.matchAll(/^\|\s*`([a-z0-9-]+)`\s*\|/gm)].map((m) => m[1]);
}

/** Runs states.js (a browser script that sets window.PV_STATES) in a fake window and returns the state list. */
export function readPreviewStates(statesJs) {
  const window = {};
  new Function('window', statesJs)(window);
  return window.PV_STATES ?? [];
}

// The two headers below say `npm run` on purpose: the approved hash of the preview (previewHash) covers them, so a new text needs an
// entry in design/APPROVED.md.
/** Content of design/ds/preview/messages.js, built from the texts that the preview shows (en = default + vi). */
export function messagesJs(en, vi) {
  return '// GENERATED from shared/i18n/en.ts + vi.ts by `npm run design:shots` — do not edit.\n' +
    `window.MESSAGES = ${JSON.stringify({ en, vi }, null, 2)};\n`;
}

/** shared/domain/schedule.ts: Bun runs TypeScript as it is. */
export async function loadDomain() {
  return import('../shared/domain/schedule.ts');
}

/** Runs data.js (a browser script that sets window.PV) in a fake window. */
export function readPreviewData(dataJs) {
  const window = {};
  new Function('window', dataJs)(window);
  return window.PV;
}

const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function wallClock(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((x) => [x.type, x.value]));
  return { dow: DOW[p.weekday], dm: `${p.day}/${p.month}`, dmy: `${p.day}/${p.month}/${p.year}`, hm: `${p.hour}:${p.minute}` };
}

/**
 * Content of design/ds/preview/schedule.js: every schedule sentence the preview needs, produced by
 * shared/domain/schedule.ts — description, warnings, cron error (en + vi) for every cron of data.js, and the next 5 runs
 * of every schedule of the form (pv.schedules).
 */
export function scheduleJs(pv, d) {
  const crons = new Set([...Object.values(pv.loops).map((l) => l.cron), ...pv.many.map((m) => m[1]), ...pv.schedules.map((x) => x.cron)]);
  const out = { desc: {}, short: {}, warn: {}, error: {}, next: {} };
  for (const cron of [...crons].sort()) {
    const ok = d.validate(cron).ok;
    const by = (fn) => ({ en: fn('en'), vi: fn('vi') });
    if (ok) {
      out.desc[cron] = by((l) => d.describe(cron, l));
      out.short[cron] = by((l) => d.describeShort(cron, l));
      out.warn[cron] = by((l) => d.warnings(cron, l).map((w) => w.message));
    } else out.error[cron] = by((l) => d.validate(cron, l).error.message);
  }
  for (const s of pv.schedules) {
    if (!d.validate(s.cron).ok) continue;
    const from = new Date(s.from);
    const runs = d.nextRuns(s.cron, s.tz, from, 5);
    const far = runs.at(-1) - from > 60 * 86400e3;
    out.next[s.key] = runs.map((r) => { const w = wallClock(r, s.tz); return [w.dow, far ? w.dmy : w.dm, w.hm, Math.round((r - from) / 1000)]; });
  }
  return '// GENERATED from shared/domain/schedule.ts (+ the crons of data.js) by `npm run design:shots` — do not edit.\n' +
    `window.PV_SCHED = ${JSON.stringify(out, null, 2)};\n`;
}

export async function loadMessages(i18nDir = DEFAULT_I18N) {
  const { en } = await import(pathToFileURL(join(i18nDir, 'en.ts')).href);
  const { vi } = await import(pathToFileURL(join(i18nDir, 'vi.ts')).href);
  return { en, vi };
}

/**
 * The messages that the preview can show: a key that `source` (preview.js and data.js) names in quotes, a plural form of such a name,
 * or a key under a name that the source builds (`howto.${i}.title`, 'day.short.' + d). A key that this misses is a problem of the drawn page ("missing
 * i18n key"), so nothing is lost in silence. The others stay out, so a new text of the app is no change of the preview.
 * @param {Record<string, string>} messages
 * @param {string} source
 */
export function usedMessages(messages, source) {
  const named = new Set([...source.matchAll(/['"`]([A-Za-z]\w*(?:\.\w+)+)['"`]/g)].map((m) => m[1]));
  const built = [...source.matchAll(/`([A-Za-z]\w*(?:\.\w+)*\.)\$\{|['"]([A-Za-z]\w*(?:\.\w+)*\.)['"] *\+/g)].map((m) => m[1] ?? m[2]);
  return Object.fromEntries(Object.entries(messages).filter(([key]) =>
    named.has(key) || named.has(key.replace(/\.(zero|one|other)$/, '')) || built.some((prefix) => key.startsWith(prefix))));
}

/** The hash of the sources of the preview: PREVIEW_SOURCES, the two generated files, and the versions of the font packages. */
export function previewHash({ designDir = DEFAULT_DESIGN, generated }) {
  const { dependencies } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const fonts = Object.entries(dependencies).filter(([name]) => name.startsWith('@fontsource/')).sort();
  const parts = [
    ...PREVIEW_SOURCES.map((name) => [name, readText(join(designDir, name))?.replaceAll('\r\n', '\n') ?? null]),
    ...GENERATED.map((name) => [name, generated[name]]),
    ['fonts', JSON.stringify(fonts)],
  ];
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** The hash of the last "Preview sources" line of design/APPROVED.md, or null. */
export function approvedHash(approvedMd) {
  return [...approvedMd.matchAll(/^- \*\*Preview sources:\*\* `sha256:([0-9a-f]{64})`/gm)].at(-1)?.[1] ?? null;
}

/**
 * Why the preview is not the approved one, or null.
 * @param {{ designDir?: string, approvedFile?: string, generated: Record<string, string> }} opts
 */
export function previewGuard({ designDir = DEFAULT_DESIGN, approvedFile = APPROVED, generated }) {
  const now = previewHash({ designDir, generated });
  const approved = approvedHash(readText(approvedFile) ?? '');
  if (approved === now) return null;
  return `the preview sources are not the approved ones: design/APPROVED.md has ${approved ? `sha256:${approved}` : 'no hash'}, the sources have sha256:${now}. ` +
    'The visual tests compare the app with this preview, so a change of it needs an approval: add an entry to design/APPROVED.md that says what ' +
    `changed and who approved it, with the line "- **Preview sources:** \`sha256:${now}\`". Do not edit an older entry.`;
}

/** Both build-output files of the preview, from their sources: { 'messages.js': …, 'schedule.js': … }. */
export async function generatedFiles({ designDir = DEFAULT_DESIGN, i18nDir = DEFAULT_I18N } = {}) {
  const { en, vi } = await loadMessages(i18nDir);
  const data = readFileSync(join(designDir, 'preview', 'data.js'), 'utf8');
  const pv = readPreviewData(data);
  const source = data + (readText(join(designDir, 'preview', 'preview.js')) ?? '');
  return { 'messages.js': messagesJs(usedMessages(en, source), usedMessages(vi, source)), 'schedule.js': scheduleJs(pv, await loadDomain()) };
}

function shotOk(file) {
  if (!existsSync(file)) return 'missing';
  const size = statSync(file).size;
  if (readFileSync(file).subarray(0, 8).toString('hex') !== PNG_SIG) return 'not a PNG';
  if (size < MIN_PNG_BYTES) return `too small (${size} bytes)`;
  return null;
}

/**
 * Checks the whole set; returns { ids, ok, missing: [{id, why}], errors: [string], notes: [string] }.
 * generated = { 'messages.js': expected content, 'schedule.js': … } — a build-output file that is present must match
 * byte for byte; a missing one only adds a note.
 * @param {{ designDir?: string, generated?: Record<string, string> }} [opts]
 */
export function checkStates({ designDir = DEFAULT_DESIGN, generated = {}, shots = true } = {}) {
  const errors = [];
  const notes = [];
  const md = readFileSync(join(designDir, 'STATES.md'), 'utf8');
  const ids = readStateIds(md);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) errors.push(`STATES.md has duplicate ids: ${[...new Set(dup)].join(', ')}`);
  if (!ids.length) errors.push('STATES.md has no state rows');
  const statesFile = join(designDir, 'preview', 'states.js');
  const preview = existsSync(statesFile) ? readPreviewStates(readFileSync(statesFile, 'utf8')).map((s) => s.id) : [];
  const extra = preview.filter((id) => !ids.includes(id));
  if (extra.length) errors.push(`states.js has states that are not in STATES.md: ${extra.join(', ')}`);
  for (const [name, want] of Object.entries(generated)) {
    const file = join(designDir, 'preview', name);
    const source = name === 'schedule.js' ? 'shared/domain/schedule.ts' : 'shared/i18n';
    const shown = relative(ROOT, file).split('\\').join('/');
    if (!existsSync(file)) notes.push(`${shown} is missing (build output of ${source}) — run bun run design:shots --dry`);
    else if (readFileSync(file, 'utf8') !== want) errors.push(`${shown} is out of date with ${source} — run bun run design:shots --dry`);
  }
  const missing = [];
  let ok = 0;
  for (const id of new Set(ids)) {
    const why = [];
    if (!preview.includes(id)) why.push('the preview cannot draw it (not in states.js)');
    for (const th of shots ? THEMES : []) {
      const bad = shotOk(join(designDir, 'preview', 'shots', `${id}-${th}.png`));
      if (bad) why.push(`${th} shot ${bad}`);
    }
    if (why.length) missing.push({ id, why: why.join('; ') });
    else ok++;
  }
  return { ids: [...new Set(ids)], ok, missing, errors, notes };
}

/**
 * Problems of one drawn page of the dry run. snap = what the page shows: { ids: { testid: visible count }, classes:
 * [every class on an element], styles: [every inline style attribute] }. requires = ['id' | 'id*count']: an id without
 * a count must be shown exactly once. known = the class names the design CSS defines.
 * @param {{ ids: Record<string, number>, classes: string[], styles: string[] }} snap
 * @param {{ requires?: string[], known: Set<string> }} opts
 */
export function checkDrawn(snap, { requires = [], known }) {
  const out = [];
  for (const r of requires) {
    const [id, n] = r.split('*');
    const want = n === undefined ? 1 : Number(n);
    const got = snap.ids[id] ?? 0;
    if (got !== want) out.push(`requires ${id}${n === undefined ? '' : '*' + n}, shows ${got}`);
  }
  for (const c of [...new Set(snap.classes)].sort()) if (!known.has(c)) out.push(`unknown class .${c}`);
  for (const st of snap.styles) if (hasColourLiteral(st) || LENGTH.test(st)) out.push(`inline style with a literal: "${st}"`);
  return out;
}

/** pngjs at deflate level 9 with the adaptive filter; RGB when every pixel is opaque. */
export function encodePng({ width, height, data }) {
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { opaque = false; break; }
  const png = new PNG({ width, height, colorType: opaque ? 2 : 6, inputHasAlpha: true });
  data.copy(png.data);
  return PNG.sync.write(png, { deflateLevel: 9, filterType: -1, colorType: opaque ? 2 : 6, inputHasAlpha: true });
}

/**
 * Re-encodes one PNG losslessly. Returns { buf, identical, before, after }: buf is the smaller of the two encodings,
 * identical is false when the re-encoded file decodes to other pixels (then buf is the original).
 * @param {Buffer} original
 * @param {(img: { width: number, height: number, data: Buffer }) => Buffer} [encode]
 */
export function compressPng(original, encode = encodePng) {
  const img = PNG.sync.read(original);
  const out = encode(img);
  const back = PNG.sync.read(out);
  const identical = back.width === img.width && back.height === img.height && back.data.equals(img.data);
  const buf = identical && out.length < original.length ? out : original;
  return { buf, identical, before: original.length, after: buf.length };
}

export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { design: { type: 'string' }, i18n: { type: 'string' }, 'no-shots': { type: 'boolean' } } });
  const designDir = values.design ? resolve(values.design) : DEFAULT_DESIGN;
  const shots = !values['no-shots'];
  const generated = await generatedFiles({ designDir, i18nDir: values.i18n ?? DEFAULT_I18N });
  const r = checkStates({ designDir, generated, shots });
  const guard = shots ? previewGuard({ designDir, approvedFile: join(designDir, '..', 'APPROVED.md'), generated }) : null;
  if (guard) r.errors.push(guard);
  for (const m of r.missing) console.log(`  missing: ${m.id} — ${m.why}`);
  for (const e of r.errors) console.log(`  error: ${e}`);
  for (const n of r.notes) console.log(`  note: ${n}`);
  console.log(shots ? `states with shots: ${r.ok}/${r.ids.length}` : `states: ${r.ok}/${r.ids.length} (shots not checked)`);
  return r.missing.length || r.errors.length || !r.ids.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await main();
}
