import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import { computeContentHash, computeSimHash } from './fingerprint.js';
import { normalizeUnicodeText, tokenizeText } from './textNormalizer.js';

export interface ProcessHtmlInput {
  url: string;
  html: string;
  httpStatus?: number;
  fetchedAt?: Date;
  lastModifiedHeader?: string;
}

export interface DocumentExtractionResult {
  url: string;
  canonicalUrl: string;
  title: string;
  description: string;
  language: string;
  headings: string[];
  content: string;
  tokens: string[];
  links: string[];
  contentHash: string;
  simHash: string;
  wordCount: number;
  contentLength: number;
  httpStatus: number;
  lastModified?: string;
  fetchedAt: Date;
}

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

const BOILERPLATE_SELECTORS = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'svg',
  'canvas',
  'nav',
  'footer',
  'aside',
  'form',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[aria-hidden="true"]',
  '.sidebar',
  '.navbar',
  '.nav',
  '.footer',
  '.cookie-banner',
  '.advertisement',
  '.ads',
].join(', ');

const MAIN_CONTENT_SELECTORS = [
  'main',
  'article',
  '[role="main"]',
  '#content',
  '.main-content',
];

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'br',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'td',
  'th',
  'tr',
  'ul',
]);

function normalizeHttpUrl(rawUrl: string, baseUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, baseUrl);
  } catch {
    return null;
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return null;
  }

  parsed.hash = '';
  parsed.username = '';
  parsed.password = '';
  parsed.hostname = parsed.hostname.toLowerCase();

  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }

  parsed.searchParams.sort();
  return parsed.toString();
}

function resolveBaseHref(rawBaseHref: string | undefined, sourceUrl: string): string {
  if (!rawBaseHref) {
    return sourceUrl;
  }
  try {
    const parsed = new URL(rawBaseHref.trim(), sourceUrl);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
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

function collectNodeText(nodes: AnyNode[], parts: string[]): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      parts.push(node.data);
      continue;
    }
    if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
      const isBlock = BLOCK_TAGS.has(node.tagName.toLowerCase());
      if (isBlock) {
        parts.push(' ');
      }
      if (node.children && node.children.length > 0) {
        collectNodeText(node.children, parts);
      }
      if (isBlock) {
        parts.push(' ');
      }
    }
  }
}

function extractReadableText($: cheerio.CheerioAPI, root: cheerio.Cheerio<AnyNode>): string {
  const parts: string[] = [];
  collectNodeText(root.toArray(), parts);
  return normalizeUnicodeText(parts.join(''));
}

export function processHtmlDocument(input: ProcessHtmlInput): DocumentExtractionResult {
  const fetchedAt = input.fetchedAt ?? new Date();
  const httpStatus = input.httpStatus ?? 200;
  const $ = cheerio.load(input.html || '');

  const rawBaseHref = $('base[href]').first().attr('href');
  const effectiveBaseUrl = resolveBaseHref(rawBaseHref, input.url);

  const rawCanonical = $('link[rel="canonical"]').first().attr('href');
  const canonicalUrl =
    (rawCanonical ? normalizeHttpUrl(rawCanonical, effectiveBaseUrl) : null) ??
    normalizeHttpUrl(input.url, input.url) ??
    input.url;

  const rawTitle =
    $('title').first().text() ||
    $('meta[property="og:title"]').first().attr('content') ||
    '';

  const rawDescription =
    $('meta[name="description"]').first().attr('content') ||
    $('meta[property="og:description"]').first().attr('content') ||
    '';

  const language = normalizeUnicodeText($('html').attr('lang') ?? '').toLowerCase();

  const metaLastModified = normalizeUnicodeText(
    $('meta[http-equiv="last-modified"]').first().attr('content') ?? ''
  );
  const lastModified = input.lastModifiedHeader || metaLastModified || undefined;

  const seenLinks = new Set<string>();
  const links: string[] = [];
  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href');
    if (!href) {
      return;
    }
    const normalized = normalizeHttpUrl(href, effectiveBaseUrl);
    if (normalized && !seenLinks.has(normalized)) {
      seenLinks.add(normalized);
      links.push(normalized);
    }
  });

  $(BOILERPLATE_SELECTORS).remove();

  let contentRoot: cheerio.Cheerio<AnyNode> = $('body').length > 0 ? $('body') : $.root();
  for (const selector of MAIN_CONTENT_SELECTORS) {
    const candidate = $(selector).first();
    if (candidate.length > 0) {
      const candidateText = extractReadableText($, candidate);
      if (candidateText.length > 0) {
        contentRoot = candidate;
        break;
      }
    }
  }

  const headings: string[] = [];
  contentRoot.find('h1, h2, h3, h4, h5, h6').each((_idx, el) => {
    const heading = extractReadableText($, $(el));
    if (heading) {
      headings.push(heading);
    }
  });

  const title = normalizeUnicodeText(rawTitle) || headings[0] || '';
  const description = normalizeUnicodeText(rawDescription);
  const content = extractReadableText($, contentRoot);
  const tokens = tokenizeText(content);
  const contentHash = computeContentHash(content.toLowerCase());
  const simHash = computeSimHash(tokens);

  return {
    url: input.url,
    canonicalUrl,
    title,
    description,
    language,
    headings,
    content,
    tokens,
    links,
    contentHash,
    simHash,
    wordCount: tokens.length,
    contentLength: content.length,
    httpStatus,
    lastModified,
    fetchedAt,
  };
}
