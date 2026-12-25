import * as cheerio from 'cheerio';
import { normalizeUrl } from './url.js';

export interface ExtractedPage {
  title: string;
  description: string;
  headings: string[];
  text: string;
  links: string[];
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function resolveBaseHref(rawBaseHref: string | undefined, sourceUrl: string): string {
  if (!rawBaseHref) {
    return sourceUrl;
  }
  try {
    const parsed = new URL(rawBaseHref.trim(), sourceUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return sourceUrl;
    }
    parsed.hash = '';
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return sourceUrl;
  }
}

export function extractPageData(html: string, sourceUrl: string): ExtractedPage {
  const $ = cheerio.load(html);

  const rawBaseHref = $('base[href]').first().attr('href');
  const effectiveBaseUrl = resolveBaseHref(rawBaseHref, sourceUrl);

  const title = collapseWhitespace($('title').first().text());

  const description = collapseWhitespace(
    $('meta[name="description"]').first().attr('content') ?? ''
  );

  const headings: string[] = [];
  $('h1, h2, h3').each((_idx, el) => {
    const headingText = collapseWhitespace($(el).text());
    if (headingText) {
      headings.push(headingText);
    }
  });

  const seenLinks = new Set<string>();
  const links: string[] = [];
  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href');
    if (!href) {
      return;
    }
    const normalized = normalizeUrl(href, effectiveBaseUrl);
    if (normalized && !seenLinks.has(normalized)) {
      seenLinks.add(normalized);
      links.push(normalized);
    }
  });

  $('script, style, noscript').remove();
  const bodySource = $('body').length > 0 ? $('body').text() : $.root().text();
  const text = collapseWhitespace(bodySource);

  return {
    title,
    description,
    headings,
    text,
    links,
  };
}
