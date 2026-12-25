import { describe, expect, it } from 'vitest';
import {
  computeContentHash,
  computeSimHash,
  hammingDistanceHex,
  isNearDuplicate,
} from '../src/fingerprint.js';
import { tokenizeText } from '../src/textNormalizer.js';

describe('fingerprint helpers', () => {
  it('produces identical SHA-256 content hashes for identical normalized text', () => {
    const a = computeContentHash('javascript event loop');
    const b = computeContentHash('javascript event loop');
    const c = computeContentHash('python event loop');

    expect(a).toHaveLength(64);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('computes 64-bit SimHash and identifies near-duplicates vs distinct documents', () => {
    const baseText =
      'JavaScript uses a single threaded event loop with a call stack microtask queue and macrotask queue to execute asynchronous callbacks efficiently.';
    const editedText =
      'JavaScript uses a single threaded event loop with a call stack microtask queue and macrotask queue to execute async callbacks efficiently.';
    const unrelatedText =
      'PostgreSQL relies on multi version concurrency control write ahead logging and balanced tree indexes for durable relational transactions.';

    const h1 = computeSimHash(tokenizeText(baseText));
    const h2 = computeSimHash(tokenizeText(editedText));
    const h3 = computeSimHash(tokenizeText(unrelatedText));

    expect(h1).toHaveLength(16);
    expect(hammingDistanceHex(h1, h1)).toBe(0);
    expect(isNearDuplicate(h1, h2, 8)).toBe(true);
    expect(hammingDistanceHex(h1, h3)).toBeGreaterThan(10);
    expect(isNearDuplicate(h1, h3, 3)).toBe(false);
  });

  it('returns zeroed SimHash for empty token lists', () => {
    expect(computeSimHash([])).toBe('0000000000000000');
  });
});
