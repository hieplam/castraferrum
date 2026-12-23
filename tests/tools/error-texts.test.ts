// A refused action reads `error.<code>`; a code with no text showed "✗ undefined" (issue 566). The limit is the ratchet
// `errorTexts.maxCodesWithoutText` of scripts/ratchets.json.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES } from '../../shared/contracts/common';
import { en } from '../../shared/i18n/en';

describe('i18n texts of the API error codes', () => {
  it('has a text for every ApiErrorCode', () => {
    const limit = JSON.parse(readFileSync(new URL('../../scripts/ratchets.json', import.meta.url), 'utf8')).errorTexts.maxCodesWithoutText;
    const without = API_ERROR_CODES.filter((code) => !(`error.${code}` in en));
    expect(without.length, `codes without a text: ${without.join(', ')}`).toBeLessThanOrEqual(limit);
  });
});
