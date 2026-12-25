import { describe, expect, it } from 'vitest';
import { extractPageData } from '../src/extractor.js';

describe('extractPageData', () => {
  it('extracts title, meta description, headings, clean text, and deduplicated links', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>  React   Hooks Guide  </title>
          <meta name="description" content="  Learn how hooks work  " />
          <style>.hidden { display: none; }</style>
        </head>
        <body>
          <h1>Introduction</h1>
          <p>UseState lets you add state.</p>
          <h2>Rules of Hooks</h2>
          <script>console.log("ignore me");</script>
          <a href="/learn">Learn</a>
          <a href="https://react.dev/learn#top">Learn Duplicate</a>
          <a href="../reference/react">Reference</a>
          <a href="mailto:test@react.dev">Email</a>
          <a href="javascript:void(0)">JS</a>
        </body>
      </html>
    `;

    const extracted = extractPageData(html, 'https://react.dev/docs/hooks');

    expect(extracted.title).toBe('React Hooks Guide');
    expect(extracted.description).toBe('Learn how hooks work');
    expect(extracted.headings).toEqual(['Introduction', 'Rules of Hooks']);
    expect(extracted.text).toContain('UseState lets you add state.');
    expect(extracted.text).not.toContain('ignore me');
    expect(extracted.text).not.toContain('display: none');
    expect(extracted.links).toEqual([
      'https://react.dev/learn',
      'https://react.dev/reference/react',
    ]);
  });

  it('respects a base tag when resolving relative links', () => {
    const html = `
      <html>
        <head><base href="https://react.dev/reference/" /></head>
        <body>
          <a href="useEffect">useEffect</a>
        </body>
      </html>
    `;

    const extracted = extractPageData(html, 'https://react.dev/index.html');
    expect(extracted.links).toEqual(['https://react.dev/reference/useEffect']);
  });

  it('handles empty or malformed HTML gracefully', () => {
    const empty = extractPageData('', 'https://react.dev/');
    expect(empty).toEqual({
      title: '',
      description: '',
      headings: [],
      text: '',
      links: [],
    });

    const malformed = extractPageData('<div><p>Broken<span>HTML<a href="/ok">Go', 'https://react.dev/');
    expect(malformed.text).toContain('Broken');
    expect(malformed.links).toEqual(['https://react.dev/ok']);
  });
});
