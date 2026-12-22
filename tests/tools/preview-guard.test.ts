import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APPROVED, approvedHash, DEFAULT_DESIGN, generatedFiles, PREVIEW_SOURCES, previewGuard, previewHash, usedMessages } from '../../scripts/design-states.mjs';

// The guard of the live reference (issue 546, choice A of the owner): the visual tests draw the approved preview in the same run, so a
// change of a preview source would move the reference in silence. The hash of the sources stands in design/APPROVED.md.
// Every expected value here has its source in that issue: "a committed hash of the preview sources that only changes with an entry".

const GENERATED = { 'messages.js': 'window.MESSAGES = {};\n', 'schedule.js': 'window.PV_SCHED = {};\n' };
const entry = (hash: string) => `## an entry, 2026-12-22\n\n- **Preview sources:** \`sha256:${hash}\`\n`;

describe('the guard of the preview sources', () => {
  let dir = '';
  let approved = '';
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'preview-guard-'));
    mkdirSync(join(dir, 'preview'));
    for (const name of PREVIEW_SOURCES) writeFileSync(join(dir, name), `/* ${name} */\n`);
    approved = join(dir, 'APPROVED.md');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const hash = (generated = GENERATED) => previewHash({ designDir: dir, generated });
  const guard = (generated = GENERATED) => previewGuard({ designDir: dir, approvedFile: approved, generated });

  it('no problem while the sources have the approved hash', () => {
    writeFileSync(approved, entry(hash()));
    expect(guard()).toBeNull();
  });

  it.each(PREVIEW_SOURCES)('a change of %s with no new entry is a problem that names both hashes and the file to edit', (name) => {
    const before = hash();
    writeFileSync(approved, entry(before));
    writeFileSync(join(dir, name), '/* changed */\n');
    expect(guard()).toContain(before);
    expect(guard()).toContain(hash());
    expect(guard()).toContain('design/APPROVED.md');
  });

  it('a change of a text or a schedule sentence that the preview shows is a problem', () => {
    writeFileSync(approved, entry(hash()));
    for (const name of Object.keys(GENERATED)) expect(guard({ ...GENERATED, [name]: 'other' }), name).not.toBeNull();
  });

  it('a new entry with the new hash clears the problem; the last entry counts', () => {
    const old = entry(hash());
    writeFileSync(join(dir, 'tokens.css'), 'changed');
    writeFileSync(approved, `${old}\n${entry(hash())}`);
    expect(guard()).toBeNull();
    writeFileSync(approved, `${entry(hash())}\n${old}`);
    expect(guard()).not.toBeNull();
  });

  it('no entry with a hash, or no file, is a problem', () => {
    expect(guard()).not.toBeNull();
    writeFileSync(approved, '## an entry with no hash\n');
    expect(guard()).not.toBeNull();
  });

  it('line endings do not count: a Windows checkout has the same hash', () => {
    const before = hash();
    for (const name of PREVIEW_SOURCES) writeFileSync(join(dir, name), `/* ${name} */\r\n`);
    expect(hash()).toBe(before);
  });
});

describe('the texts of the preview', () => {
  const source = "t('nav.loops'); tn('row.count', n); const PILL = ['s', 'status.on']; t(`howto.${i}.title`); tn(b + '.x'); t('day.short.' + d);";

  it('keeps the keys that the preview names, their plural forms and the keys of a built name, and leaves the others', () => {
    const all = { 'nav.loops': 'a', 'nav.other': 'b', 'row.count.zero': 'c', 'row.count.one': 'd', 'row.count.other': 'e', 'row.counted': 'f', 'status.on': 'g', 'howto.1.title': 'h', 'day.short.0': 'i', 'day.long.0': 'j', 'error.X': 'k' };
    expect(Object.keys(usedMessages(all, source))).toEqual(['nav.loops', 'row.count.zero', 'row.count.one', 'row.count.other', 'status.on', 'howto.1.title', 'day.short.0']);
  });
});

describe('this repository', () => {
  it('the preview sources have the hash of the last entry of design/APPROVED.md', async () => {
    expect(approvedHash(readFileSync(APPROVED, 'utf8'))).toMatch(/^[0-9a-f]{64}$/);
    expect(previewGuard({ generated: await generatedFiles() })).toBeNull();
  });

  it('the hash covers every file that the preview page loads', () => {
    const html = readFileSync(join(DEFAULT_DESIGN, 'preview', 'app.html'), 'utf8');
    const loaded = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => (m[1]!.startsWith('../') ? m[1]!.slice(3) : `preview/${m[1]!}`));
    expect(loaded.length).toBeGreaterThan(5);
    const covered = [...PREVIEW_SOURCES, ...Object.keys(GENERATED).map((name) => `preview/${name}`)];
    expect(loaded.filter((name) => !covered.includes(name))).toEqual([]);
  });
});
