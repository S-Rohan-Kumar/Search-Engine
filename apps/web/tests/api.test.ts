import { describe, expect, it } from 'vitest';
import { buildSearchQueryString } from '../src/api.js';

describe('buildSearchQueryString', () => {
  it('encodes query parameters for the search API cleanly', () => {
    const qs = buildSearchQueryString({
      q: '"event loop" -angular',
      limit: 20,
      offset: 10,
      domain: 'react.dev',
      mode: 'bm25_combined',
      explain: true,
    });

    const parsed = new URLSearchParams(qs);
    expect(parsed.get('q')).toBe('"event loop" -angular');
    expect(parsed.get('limit')).toBe('20');
    expect(parsed.get('offset')).toBe('10');
    expect(parsed.get('domain')).toBe('react.dev');
    expect(parsed.get('mode')).toBe('bm25_combined');
    expect(parsed.get('explain')).toBe('true');
  });

  it('omits empty optional parameters', () => {
    const qs = buildSearchQueryString({ q: 'react', domain: '' });
    const parsed = new URLSearchParams(qs);
    expect(parsed.get('q')).toBe('react');
    expect(parsed.has('domain')).toBe(false);
    expect(parsed.has('explain')).toBe(false);
  });
});
