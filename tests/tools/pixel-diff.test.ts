// The limits of every visual comparison (UI uplift, task U13), both in tests/visual/pixel-diff.ts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareRegions, MAX_RATIO, PIXEL_THRESHOLD } from '../visual/pixel-diff';

type Rgb = [number, number, number];

describe('pixel-diff', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'lc-pixel-diff-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** A 20 by 20 picture of one colour. */
  function solid(name: string, [r, g, b]: Rgb): string {
    const png = new PNG({ width: 20, height: 20 });
    for (let i = 0; i < png.data.length; i += 4) png.data.set([r, g, b, 255], i);
    const path = join(dir, `${name}.png`);
    writeFileSync(path, PNG.sync.write(png));
    return path;
  }
  const compare = (expected: Rgb, actual: Rgb) =>
    compareRegions(solid('expected', expected), solid('actual', actual), [{ name: 'all', rect: { x: 0, y: 0, width: 20, height: 20 } }], join(dir, 'diff.png'))[0]!;

  it('MAX_RATIO is 0.001 (mismatched pixels / compared pixels per region)', () => {
    expect(MAX_RATIO).toBe(0.001);
  });

  it('PIXEL_THRESHOLD is at most 0.05 (the colour distance that counts as equal)', () => {
    expect(PIXEL_THRESHOLD).toBeLessThanOrEqual(0.05);
  });

  // Issue 551: the accent of the light theme, #0f766e, and a near blue, #0f5a96.
  it('counts every pixel of a near colour as mismatched', () => {
    expect(compare([0x0f, 0x76, 0x6e], [0x0f, 0x5a, 0x96]).mismatched).toBe(400);
  });

  it('counts no pixel of the same colour', () => {
    expect(compare([0x0f, 0x76, 0x6e], [0x0f, 0x76, 0x6e]).mismatched).toBe(0);
  });
});
