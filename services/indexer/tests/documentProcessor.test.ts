import { describe, expect, it } from 'vitest';
import { isNearDuplicate } from '../src/fingerprint.js';
import { processHtmlDocument } from '../src/documentProcessor.js';

describe('processHtmlDocument', () => {
  it('removes boilerplate, preserves block spacing, and extracts structured metadata', () => {
    const html = `
      <!doctype html>
      <html lang="EN-US">
        <head>
          <title>Understanding Event Loop</title>
          <meta name="description" content="Learn about JavaScript execution" />
          <link rel="canonical" href="/event-loop/" />
          <style>.nav { color: red; }</style>
        </head>
        <body>
          <nav>
            <a href="/docs">Docs</a>
            <a href="/about">About</a>
          </nav>
          <aside class="sidebar">Sidebar Widget</aside>
          <main>
            <h1>Understanding Event Loop</h1>
            <p>JavaScript uses an event loop.</p>
            <h2>Task Queue</h2>
            <ul><li>Microtasks</li><li>Macrotasks</li></ul>
            <a href="https://example.com/promises#top">Promises</a>
          </main>
          <div class="cookie-banner">Accept cookies</div>
          <footer>Copyright 2026</footer>
          <script>window.secret = 1;</script>
        </body>
      </html>
    `;

    const doc = processHtmlDocument({
      url: 'https://example.com/event-loop?utm=1',
      html,
      httpStatus: 200,
      lastModifiedHeader: 'Wed, 21 Oct 2026 07:28:00 GMT',
    });

    expect(doc.canonicalUrl).toBe('https://example.com/event-loop');
    expect(doc.title).toBe('Understanding Event Loop');
    expect(doc.description).toBe('Learn about JavaScript execution');
    expect(doc.language).toBe('en-us');
    expect(doc.lastModified).toBe('Wed, 21 Oct 2026 07:28:00 GMT');
    expect(doc.headings).toEqual(['Understanding Event Loop', 'Task Queue']);
    expect(doc.content).toBe(
      'Understanding Event Loop JavaScript uses an event loop. Task Queue Microtasks Macrotasks Promises'
    );
    expect(doc.content).not.toContain('Sidebar Widget');
    expect(doc.content).not.toContain('Accept cookies');
    expect(doc.content).not.toContain('Copyright 2026');
    expect(doc.content).not.toContain('window.secret');
    expect(doc.links).toEqual([
      'https://example.com/docs',
      'https://example.com/about',
      'https://example.com/promises',
    ]);
    expect(doc.wordCount).toBe(doc.tokens.length);
    expect(doc.contentHash).toHaveLength(64);
    expect(doc.simHash).toHaveLength(16);
  });

  it('produces identical contentHash when only boilerplate or whitespace changes', () => {
    const htmlA = `
      <html><body>
        <nav>Menu A</nav>
        <article><h1>Guide</h1><p>Redis sorted sets power the URL frontier.</p></article>
      </body></html>
    `;
    const htmlB = `
      <html><body>
        <nav>Menu B Updated</nav>
        <article><h1>Guide</h1>
          <p>Redis   sorted sets   power the URL frontier.</p>
        </article>
        <footer>New Footer</footer>
      </body></html>
    `;

    const docA = processHtmlDocument({ url: 'https://example.com/a', html: htmlA });
    const docB = processHtmlDocument({ url: 'https://example.com/b', html: htmlB });

    expect(docA.contentHash).toBe(docB.contentHash);
    expect(isNearDuplicate(docA.simHash, docB.simHash, 0)).toBe(true);
  });

  it('handles empty, malformed, and unusual HTML safely without crashing', () => {
    const emptyDoc = processHtmlDocument({ url: 'https://example.com/empty', html: '' });
    expect(emptyDoc.title).toBe('');
    expect(emptyDoc.content).toBe('');
    expect(emptyDoc.tokens).toEqual([]);
    expect(emptyDoc.links).toEqual([]);
    expect(emptyDoc.wordCount).toBe(0);

    const malformedDoc = processHtmlDocument({
      url: 'https://example.com/broken',
      html: '<div><h1>Broken Page</h1><p>Unclosed tags<span>everywhere<a href="/next">Next',
    });
    expect(malformedDoc.title).toBe('Broken Page');
    expect(malformedDoc.content).toContain('Unclosed tags');
    expect(malformedDoc.links).toEqual(['https://example.com/next']);
  });
});
