import { describe, expect, it } from 'vitest';
import { normalizeUnicodeText, tokenizeText } from '../src/textNormalizer.js';

describe('normalizeUnicodeText', () => {
  it('applies NFKC normalization, strips zero-width characters, and collapses whitespace', () => {
    const raw = '  Ｆａｓｔ\u200B   Search\n\tEngine\uFEFF  ';
    expect(normalizeUnicodeText(raw)).toBe('Fast Search Engine');
  });

  it('handles empty strings safely', () => {
    expect(normalizeUnicodeText('')).toBe('');
    expect(normalizeUnicodeText('   \n\t  ')).toBe('');
  });
});

describe('tokenizeText', () => {
  it('extracts lowercase alphanumeric Unicode tokens', () => {
    expect(tokenizeText('JavaScript Event-Loop & Café 2026!')).toEqual([
      'javascript',
      'event',
      'loop',
      'café',
      '2026',
    ]);
  });

  it('returns an empty array for punctuation-only or empty input', () => {
    expect(tokenizeText('')).toEqual([]);
    expect(tokenizeText('--- !!! ??? ...')).toEqual([]);
  });
});
