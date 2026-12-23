// i18n keys en <-> vi (UC-18 "no text lacks a translation"): the same key set, no empty string, the same `{x}` parameters.
// The key set comes from en.ts (`MessageKey`); vi.ts is `Record<MessageKey, string>`, so the typecheck already catches a
// missing key. This test also catches an extra key, an empty string and a parameter mismatch (for example `{n}` in en
// that vi forgot: the Vietnamese UI would show no number).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES } from '../contracts/common';
import { en, type MessageKey } from './en';
import { vi } from './vi';

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n key sets en <-> vi', () => {
  it('has one key set', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
  });

  it('has no empty string', () => {
    for (const [lang, msgs] of [['en', en], ['vi', vi]] as const) {
      const empty = Object.entries(msgs).filter(([, v]) => v.trim() === '').map(([k]) => k);
      expect(empty, `${lang} has empty strings`).toEqual([]);
    }
  });

  it('gives every key the same {x} parameters in both languages', () => {
    const mismatched = (Object.keys(en) as MessageKey[])
      .filter((k) => JSON.stringify(params(en[k])) !== JSON.stringify(params(vi[k] ?? '')))
      .map((k) => `${k}: en ${params(en[k]).join(',')} != vi ${params(vi[k] ?? '').join(',')}`);
    expect(mismatched).toEqual([]);
  });
});

describe('i18n texts of the API error codes', () => {
  // A refused action reads `error.<code>`; a code with no text showed "✗ undefined" (issue 566).
  it('has a text for every ApiErrorCode', () => {
    const limit = JSON.parse(readFileSync(new URL('../../scripts/ratchets.json', import.meta.url), 'utf8')).errorTexts.maxCodesWithoutText;
    const without = API_ERROR_CODES.filter((code) => !(`error.${code}` in en));
    expect(without.length, `codes without a text: ${without.join(', ')}`).toBeLessThanOrEqual(limit);
  });
});
