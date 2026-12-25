import type { HealthStatus, WebsiteConfig } from '@crawlscope/shared-types';

export interface ScoreTermContribution {
  term: string;
  field: string;
  tf: number;
  df: number;
  idf: number;
  docLength: number;
  avgDocLength: number;
  score: number;
}

export interface ScoreExplanation {
  totalScore: number;
  bodyScore: number;
  titleScore: number;
  headingsScore: number;
  pagerankScore: number;
  terms: ScoreTermContribution[];
}

export interface SearchResult {
  documentId: number;
  title: string;
  url: string;
  snippet: string;
  score: number;
  rank: number;
  fetchedAt: number;
  explanation?: ScoreExplanation;
}

export interface SearchApiResponse {
  query: string;
  totalResults: number;
  tookMs: number;
  engineTookUs: number;
  offset: number;
  limit: number;
  rankingMode: string;
  results: SearchResult[];
}

export interface CrawlJob {
  id: string;
  websiteId: string;
  status: string;
  pagesCrawled: number;
  pagesFailed: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface IndexStats {
  version: number;
  segmentCount: number;
  liveDocuments: number;
  tombstoneCount: number;
  retiredPendingCount: number;
}

export interface AnalyticsPayload {
  corpus: {
    totalWebsites: number;
    totalUrls: number;
    urlsByStatus: Record<string, number>;
    indexedDocuments: number;
    pendingIndexDocuments: number;
    totalCrawlAttempts: number;
    failedCrawlAttempts: number;
    avgCrawlDurationMs: number;
  } | null;
  search: {
    totalQueries: number;
    zeroResultQueries: number;
    latencyPercentiles: { p50Ms: number; p95Ms: number; p99Ms: number };
    popularQueries: Array<{ query: string; count: number; avgTookMs: number; avgResults: number }>;
    zeroResultList: Array<{ query: string; count: number; lastSeenAt: string }>;
  } | null;
  index: IndexStats | null;
  frontier: {
    pending: number;
    processing: number;
    retryWait: number;
    completed: number;
    failed: number;
    dedup: number;
  } | null;
  workers: Array<{
    workerId: string;
    pid: number;
    status: string;
    activeTasks: number;
    completedCount: number;
    failedCount: number;
    lastHeartbeatAt: number;
  }>;
}

export interface DocumentDetailResponse {
  document: {
    id: number;
    url: string;
    canonicalUrl: string | null;
    title: string;
    description: string;
    headings: string[];
    content: string;
    contentHash: string;
    simHash: string;
    wordCount: number;
    httpStatus: number;
    indexStatus: string;
    fetchedAt: string;
    links: string[];
  };
  crawlAttempts: Array<{
    id: number;
    workerId: string;
    httpStatus: number | null;
    durationMs: number;
    error: string | null;
    attemptedAt: string;
  }>;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export function buildSearchQueryString(params: {
  q: string;
  limit?: number;
  offset?: number;
  domain?: string;
  mode?: string;
  explain?: boolean;
}): string {
  const search = new URLSearchParams();
  search.set('q', params.q);
  if (params.limit !== undefined) search.set('limit', String(params.limit));
  if (params.offset !== undefined) search.set('offset', String(params.offset));
  if (params.domain) search.set('domain', params.domain);
  if (params.mode) search.set('mode', params.mode);
  if (params.explain) search.set('explain', 'true');
  return search.toString();
}

export const apiClient = {
  getHealth: () => fetchJson<HealthStatus>('/health'),
  search: (params: {
    q: string;
    limit?: number;
    offset?: number;
    domain?: string;
    mode?: string;
    explain?: boolean;
  }) => fetchJson<SearchApiResponse>(`/api/search?${buildSearchQueryString(params)}`),
  suggest: (q: string) =>
    fetchJson<{ query: string; suggestions: string[] }>(
      `/api/search/suggest?q=${encodeURIComponent(q)}`
    ),
  getDocument: (id: number) => fetchJson<DocumentDetailResponse>(`/api/documents/${id}`),
  listWebsites: () => fetchJson<{ websites: WebsiteConfig[] }>('/api/websites'),
  createWebsite: (payload: {
    name: string;
    baseUrl: string;
    allowedDomains: string[];
    seedUrls: string[];
    maxDepth: number;
    maxPages: number;
    maxConcurrencyPerDomain: number;
  }) =>
    fetchJson<WebsiteConfig>('/api/websites', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteWebsite: (id: string) =>
    fetchJson<void>(`/api/websites/${id}`, { method: 'DELETE' }),
  listCrawls: () => fetchJson<{ jobs: CrawlJob[] }>('/api/crawls'),
  startCrawl: (websiteId: string) =>
    fetchJson<{ job: CrawlJob; seededCount: number }>('/api/crawls', {
      method: 'POST',
      body: JSON.stringify({ websiteId }),
    }),
  pauseCrawl: (id: string) =>
    fetchJson<CrawlJob>(`/api/crawls/${id}/pause`, { method: 'POST' }),
  resumeCrawl: (id: string) =>
    fetchJson<CrawlJob>(`/api/crawls/${id}/resume`, { method: 'POST' }),
  cancelCrawl: (id: string) =>
    fetchJson<CrawlJob>(`/api/crawls/${id}/cancel`, { method: 'POST' }),
  syncIndex: () =>
    fetchJson<{ indexedCount: number; stats: IndexStats }>('/api/index/sync', {
      method: 'POST',
      body: JSON.stringify({ limit: 200 }),
    }),
  compactIndex: () =>
    fetchJson<{ version: number; retiredCount: number; stats: IndexStats }>(
      '/api/index/compact',
      { method: 'POST' }
    ),
  getAnalytics: () => fetchJson<AnalyticsPayload>('/api/analytics'),
};
