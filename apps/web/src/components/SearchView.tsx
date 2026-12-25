import { useEffect, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  Filter,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  apiClient,
  type DocumentDetailResponse,
  type SearchApiResponse,
  type SearchResult,
} from '../api';

export function SearchView() {
  const [query, setQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState('');
  const [rankingMode, setRankingMode] = useState('bm25_combined');
  const [offset, setOffset] = useState(0);
  const [limit] = useState(10);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<SearchApiResponse | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [history, setHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('crawlscope_search_history');
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [expandedExplain, setExpandedExplain] = useState<Record<number, boolean>>({});
  const [inspectedDoc, setInspectedDoc] = useState<DocumentDetailResponse | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  useEffect(() => {
    if (query.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      apiClient
        .suggest(query)
        .then((res) => setSuggestions(res.suggestions))
        .catch(() => setSuggestions([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  async function executeSearch(nextOffset = 0, overrideQuery?: string) {
    const activeQuery = (overrideQuery ?? query).trim();
    if (!activeQuery) {
      return;
    }

    setLoading(true);
    setError(null);
    setOffset(nextOffset);
    setSuggestions([]);

    try {
      const res = await apiClient.search({
        q: activeQuery,
        offset: nextOffset,
        limit,
        domain: domainFilter.trim() || undefined,
        mode: rankingMode,
        explain: true,
      });
      setResponse(res);

      const updatedHistory = [
        activeQuery,
        ...history.filter((item) => item !== activeQuery),
      ].slice(0, 6);
      setHistory(updatedHistory);
      try {
        localStorage.setItem('crawlscope_search_history', JSON.stringify(updatedHistory));
      } catch {
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void executeSearch(0);
  }

  async function openInspector(docId: number) {
    setInspectLoading(true);
    try {
      const detail = await apiClient.getDocument(docId);
      setInspectedDoc(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect document');
    } finally {
      setInspectLoading(false);
    }
  }

  function toggleExplain(docId: number) {
    setExpandedExplain((prev) => ({ ...prev, [docId]: !prev[docId] }));
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6 shadow-lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="relative flex flex-col gap-3 md:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-3.5 h-5 w-5 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder='Search docs... e.g. (javascript OR python) AND "event loop" -angular site:react.dev'
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-3 pl-11 pr-4 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              {suggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-full z-20 mt-1 rounded-lg border border-slate-700 bg-slate-900 py-1 shadow-xl">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setQuery(s);
                        void executeSearch(0, s);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-200 hover:bg-slate-800"
                    >
                      <Search className="h-3.5 w-3.5 text-slate-400" />
                      <span>{s}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-sky-500 px-6 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
            >
              {loading ? 'Searching...' : 'Search'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <Filter className="h-3.5 w-3.5" />
              <input
                type="text"
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.target.value)}
                placeholder="Domain filter (e.g. react.dev)"
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5" />
              <select
                value={rankingMode}
                onChange={(e) => setRankingMode(e.target.value)}
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
              >
                <option value="bm25_combined">BM25 + Title/Heading Signals</option>
                <option value="bm25">Standard BM25</option>
                <option value="tf_idf">TF-IDF</option>
              </select>
            </div>
          </div>

          {history.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              {history.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setQuery(item);
                    void executeSearch(0, item);
                  }}
                  className="rounded-full border border-slate-800 bg-slate-950 px-3 py-1 text-xs text-slate-300 hover:border-sky-600 hover:text-sky-300"
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </form>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {response && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>
              Found <strong className="text-slate-200">{response.totalResults}</strong> results in{' '}
              <strong className="text-slate-200">{response.tookMs} ms</strong> (C++ core:{' '}
              {response.engineTookUs} us)
            </span>
            <span>Mode: {response.rankingMode}</span>
          </div>

          {response.results.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
              No matching documents found. Try relaxing filters or using OR operators.
            </div>
          ) : (
            <div className="space-y-3">
              {response.results.map((item: SearchResult) => {
                const isOpen = !!expandedExplain[item.documentId];
                return (
                  <div
                    key={item.documentId}
                    className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 transition hover:border-slate-700"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-xs font-mono text-slate-400">
                            #{item.rank}
                          </span>
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-base font-semibold text-sky-400 hover:underline"
                          >
                            <span>{item.title}</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                        <div className="mt-1 text-xs text-emerald-400/90 break-all">
                          {item.url}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-mono text-sky-300">
                          BM25: {item.score.toFixed(4)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void openInspector(item.documentId)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 hover:border-slate-500"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          Inspect
                        </button>
                      </div>
                    </div>

                    <p
                      className="mt-3 text-sm leading-relaxed text-slate-300"
                      dangerouslySetInnerHTML={{ __html: item.snippet }}
                    />

                    {item.explanation && (
                      <div className="mt-3 border-t border-slate-800 pt-3">
                        <button
                          type="button"
                          onClick={() => toggleExplain(item.documentId)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-200"
                        >
                          {isOpen ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                          Why this score?
                        </button>

                        {isOpen && (
                          <div className="mt-3 space-y-2 rounded-lg bg-slate-950/90 p-3 text-xs">
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                              <div>
                                <span className="text-slate-500">Body:</span>{' '}
                                <span className="font-mono text-slate-200">
                                  {item.explanation.bodyScore.toFixed(4)}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Title:</span>{' '}
                                <span className="font-mono text-slate-200">
                                  {item.explanation.titleScore.toFixed(4)}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">Headings:</span>{' '}
                                <span className="font-mono text-slate-200">
                                  {item.explanation.headingsScore.toFixed(4)}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500">PageRank:</span>{' '}
                                <span className="font-mono text-slate-200">
                                  {item.explanation.pagerankScore.toFixed(4)}
                                </span>
                              </div>
                            </div>

                            {item.explanation.terms.length > 0 && (
                              <div className="overflow-x-auto pt-1">
                                <table className="w-full text-left font-mono text-[11px] text-slate-300">
                                  <thead>
                                    <tr className="border-b border-slate-800 text-slate-500">
                                      <th className="py-1 pr-3">Term</th>
                                      <th className="py-1 pr-3">Field</th>
                                      <th className="py-1 pr-3">TF</th>
                                      <th className="py-1 pr-3">DF</th>
                                      <th className="py-1 pr-3">IDF</th>
                                      <th className="py-1">Score</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {item.explanation.terms.map((t, idx) => (
                                      <tr key={`${t.term}-${t.field}-${idx}`}>
                                        <td className="py-1 pr-3 text-sky-300">{t.term}</td>
                                        <td className="py-1 pr-3">{t.field}</td>
                                        <td className="py-1 pr-3">{t.tf}</td>
                                        <td className="py-1 pr-3">{t.df}</td>
                                        <td className="py-1 pr-3">{t.idf.toFixed(3)}</td>
                                        <td className="py-1">{t.score.toFixed(4)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {response.totalResults > limit && (
            <div className="flex items-center justify-between pt-2 text-xs">
              <button
                type="button"
                disabled={offset === 0 || loading}
                onClick={() => void executeSearch(Math.max(0, offset - limit))}
                className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-slate-200 disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-slate-400">
                Page {Math.floor(offset / limit) + 1} of{' '}
                {Math.max(1, Math.ceil(response.totalResults / limit))}
              </span>
              <button
                type="button"
                disabled={offset + limit >= response.totalResults || loading}
                onClick={() => void executeSearch(offset + limit)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-slate-200 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}

      {(inspectLoading || inspectedDoc) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-lg font-semibold text-slate-100">
                  {inspectLoading ? 'Loading document...' : inspectedDoc?.document.title}
                </h3>
                {inspectedDoc && (
                  <p className="mt-1 text-xs text-emerald-400 break-all">
                    {inspectedDoc.document.url}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setInspectedDoc(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {inspectedDoc && (
              <div className="mt-4 space-y-4 text-xs text-slate-300">
                <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-950 p-3 sm:grid-cols-4">
                  <div>
                    <span className="text-slate-500">Doc ID:</span> {inspectedDoc.document.id}
                  </div>
                  <div>
                    <span className="text-slate-500">Status:</span>{' '}
                    {inspectedDoc.document.indexStatus}
                  </div>
                  <div>
                    <span className="text-slate-500">Words:</span>{' '}
                    {inspectedDoc.document.wordCount}
                  </div>
                  <div>
                    <span className="text-slate-500">HTTP:</span>{' '}
                    {inspectedDoc.document.httpStatus}
                  </div>
                </div>
                <div>
                  <div className="mb-1 font-semibold text-slate-400">Extracted Content</div>
                  <p className="max-h-56 overflow-y-auto rounded-lg bg-slate-950 p-3 leading-relaxed text-slate-300">
                    {inspectedDoc.document.content}
                  </p>
                </div>
                <div>
                  <div className="mb-1 font-semibold text-slate-400">
                    Fingerprints
                  </div>
                  <div className="rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-400 break-all">
                    <div>SHA-256: {inspectedDoc.document.contentHash}</div>
                    <div>SimHash: {inspectedDoc.document.simHash}</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
