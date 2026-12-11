import { describe, expect, it } from 'vitest';
import { isAllowedDomain, normalizeUrl } from '../src/url.js';

describe('normalizeUrl', () => {
  it('resolves relative URLs against a base URL', () => {
    expect(normalizeUrl('/learn/thinking-in-react', 'https://react.dev/learn')).toBe(
      'https://react.dev/learn/thinking-in-react'
    );
    expect(normalizeUrl('../reference', 'https://react.dev/learn/hooks')).toBe(
      'https://react.dev/reference'
    );
  });

  it('lowercases scheme and host and strips default ports', () => {
    expect(normalizeUrl('HTTPS://REACT.DEV:443/learn')).toBe('https://react.dev/learn');
    expect(normalizeUrl('HTTP://Example.COM:80/docs')).toBe('http://example.com/docs');
    expect(normalizeUrl('http://Example.COM:8080/docs')).toBe('http://example.com:8080/docs');
  });

  it('strips fragments and credentials', () => {
    expect(normalizeUrl('https://user:pass@react.dev/learn#installation')).toBe(
      'https://react.dev/learn'
    );
  });

  it('normalizes trailing slashes consistently', () => {
    expect(normalizeUrl('https://react.dev')).toBe('https://react.dev/');
    expect(normalizeUrl('https://react.dev/')).toBe('https://react.dev/');
    expect(normalizeUrl('https://react.dev/learn/')).toBe('https://react.dev/learn');
  });

  it('sorts query parameters deterministically', () => {
    expect(normalizeUrl('https://example.com/search?b=2&a=1')).toBe(
      'https://example.com/search?a=1&b=2'
    );
  });

  it('rejects invalid URLs and non-HTTP schemes', () => {
    expect(normalizeUrl('')).toBeNull();
    expect(normalizeUrl('   ')).toBeNull();
    expect(normalizeUrl('javascript:void(0)', 'https://react.dev')).toBeNull();
    expect(normalizeUrl('mailto:team@react.dev', 'https://react.dev')).toBeNull();
    expect(normalizeUrl('ftp://files.example.com/archive.zip')).toBeNull();
    expect(normalizeUrl('not a valid url')).toBeNull();
  });
});

describe('isAllowedDomain', () => {
  it('matches exact allowed domains case-insensitively', () => {
    expect(isAllowedDomain('https://REACT.DEV/learn', ['react.dev'])).toBe(true);
    expect(isAllowedDomain('https://evil.com/react.dev', ['react.dev'])).toBe(false);
  });

  it('enforces subdomain matching only when enabled', () => {
    expect(isAllowedDomain('https://blog.react.dev/post', ['react.dev'], false)).toBe(false);
    expect(isAllowedDomain('https://blog.react.dev/post', ['react.dev'], true)).toBe(true);
    expect(isAllowedDomain('https://notreact.dev/post', ['react.dev'], true)).toBe(false);
  });

  it('returns false for empty allowlists or invalid URLs', () => {
    expect(isAllowedDomain('https://react.dev/', [])).toBe(false);
    expect(isAllowedDomain('invalid-url', ['react.dev'])).toBe(false);
  });
});
