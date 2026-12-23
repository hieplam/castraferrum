// A refused action reads `error.<code>`; a code with no text showed "✗ undefined" (issue 566), and a code that borrowed
// the text of NETWORK called a server that had answered unreachable (issue 584). The limits are the ratchets
// `errorTexts.*` of scripts/ratchets.json.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES } from '../../shared/contracts/common';
import { en } from '../../shared/i18n/en';
import { vi } from '../../shared/i18n/vi';

const limits = JSON.parse(readFileSync(new URL('../../scripts/ratchets.json', import.meta.url), 'utf8')).errorTexts;

describe('i18n texts of the API error codes', () => {
  it('has a text for every ApiErrorCode', () => {
    const without = API_ERROR_CODES.filter((code) => !(`error.${code}` in en));
    expect(without.length, `codes without a text: ${without.join(', ')}`).toBeLessThanOrEqual(limits.maxCodesWithoutText);
  });

  // source: issue 584 (a server that answered is not called unreachable)
  it.each([['en', en], ['vi', vi]] as const)('gives no ApiErrorCode the NETWORK text (%s)', (_lang, messages) => {
    const texts: Record<string, string> = messages;
    const borrowed = API_ERROR_CODES.filter((code) => texts[`error.${code}`] === messages['error.NETWORK']);
    expect(borrowed.length, `codes with the NETWORK text: ${borrowed.join(', ')}`).toBeLessThanOrEqual(limits.maxCodesWithNetworkText);
  });
});
