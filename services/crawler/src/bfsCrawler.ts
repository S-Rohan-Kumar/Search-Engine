import { extractPageData } from './extractor.js';
import { fetchPage, type FetchFailureReason } from './fetcher.js';
import { isAllowedDomain, normalizeUrl } from './url.js';

export interface CrawlOptions {
  seedUrls: string[];
  allowedDomains: string[];
  maxDepth?: number;
  maxPages?: number;
  includeSubdomains?: boolean;
  delayMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  allowPrivateNetwork?: boolean;
}

export interface CrawledPage {
  url: string;
  finalUrl: string;
  depth: number;
  discoveredFrom?: string;
  status: number;
  title: string;
  description: string;
  headings: string[];
  text: string;
  links: string[];
  html?: string;
  durationMs: number;
}

export interface CrawlFailure {
  url: string;
  depth: number;
  reason: FetchFailureReason;
  status?: number;
  error: string;
}

export interface CrawlReport {
  pages: CrawledPage[];
  failures: CrawlFailure[];
  discoveredCount: number;
  visitedCount: number;
  durationMs: number;
}

interface QueueItem {
  url: string;
  depth: number;
  discoveredFrom?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runBfsCrawl(options: CrawlOptions): Promise<CrawlReport> {
  const startTime = Date.now();
  const maxDepth = options.maxDepth ?? 2;
  const maxPages = options.maxPages ?? 50;
  const includeSubdomains = options.includeSubdomains ?? false;
  const delayMs = options.delayMs ?? 0;

  const queue: QueueItem[] = [];
  let queueHead = 0;

  const enqueued = new Set<string>();
  const visited = new Set<string>();
  const pages: CrawledPage[] = [];
  const failures: CrawlFailure[] = [];

  for (const rawSeed of options.seedUrls) {
    const normalized = normalizeUrl(rawSeed);
    if (
      normalized &&
      isAllowedDomain(normalized, options.allowedDomains, includeSubdomains) &&
      !enqueued.has(normalized)
    ) {
      enqueued.add(normalized);
      queue.push({ url: normalized, depth: 0 });
    }
  }

  let fetchCount = 0;

  while (queueHead < queue.length && pages.length < maxPages) {
    const current = queue[queueHead++];
    if (!current || visited.has(current.url)) {
      continue;
    }

    visited.add(current.url);

    if (delayMs > 0 && fetchCount > 0) {
      await sleep(delayMs);
    }
    fetchCount++;

    const fetchResult = await fetchPage(current.url, {
      timeoutMs: options.timeoutMs,
      maxBytes: options.maxBytes,
      maxRedirects: options.maxRedirects,
      userAgent: options.userAgent,
      allowedDomains: options.allowedDomains,
      includeSubdomains,
      allowPrivateNetwork: options.allowPrivateNetwork,
    });

    if (!fetchResult.ok) {
      failures.push({
        url: current.url,
        depth: current.depth,
        reason: fetchResult.reason,
        status: fetchResult.status,
        error: fetchResult.error,
      });
      continue;
    }

    const alreadyVisitedRedirect =
      fetchResult.finalUrl !== current.url && visited.has(fetchResult.finalUrl);
    visited.add(fetchResult.finalUrl);

    if (alreadyVisitedRedirect) {
      continue;
    }

    const extracted = extractPageData(fetchResult.html, fetchResult.finalUrl);

    pages.push({
      url: current.url,
      finalUrl: fetchResult.finalUrl,
      depth: current.depth,
      discoveredFrom: current.discoveredFrom,
      status: fetchResult.status,
      title: extracted.title,
      description: extracted.description,
      headings: extracted.headings,
      text: extracted.text,
      links: extracted.links,
      durationMs: fetchResult.durationMs,
    });

    if (current.depth < maxDepth) {
      for (const link of extracted.links) {
        if (
          isAllowedDomain(link, options.allowedDomains, includeSubdomains) &&
          !enqueued.has(link) &&
          !visited.has(link)
        ) {
          enqueued.add(link);
          queue.push({
            url: link,
            depth: current.depth + 1,
            discoveredFrom: fetchResult.finalUrl,
          });
        }
      }
    }
  }

  return {
    pages,
    failures,
    discoveredCount: enqueued.size,
    visitedCount: visited.size,
    durationMs: Date.now() - startTime,
  };
}
