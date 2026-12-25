import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Database, Layers, RefreshCw } from 'lucide-react';
import { apiClient, type AnalyticsPayload } from '../api';

export function AnalyticsView() {
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadAnalytics() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getAnalytics();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAnalytics();
  }, []);

  async function handleSyncIndex() {
    setError(null);
    try {
      const res = await apiClient.syncIndex();
      setActionMessage(`Synced ${res.indexedCount} pending document(s) into C++ segments.`);
      await loadAnalytics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sync index');
    }
  }

  async function handleCompactIndex() {
    setError(null);
    try {
      const res = await apiClient.compactIndex();
      setActionMessage(
        `Compacted to version ${res.version} (${res.retiredCount} retired segment files cleaned).`
      );
      await loadAnalytics();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compact index');
    }
  }

  const latencyChartData = data?.search
    ? [
        { metric: 'P50', ms: data.search.latencyPercentiles.p50Ms },
        { metric: 'P95', ms: data.search.latencyPercentiles.p95Ms },
        { metric: 'P99', ms: data.search.latencyPercentiles.p99Ms },
      ]
    : [];

  const frontierChartData = data?.frontier
    ? [
        { stage: 'Pending', count: data.frontier.pending },
        { stage: 'Processing', count: data.frontier.processing },
        { stage: 'Retry', count: data.frontier.retryWait },
        { stage: 'Completed', count: data.frontier.completed },
        { stage: 'Failed', count: data.frontier.failed },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-100">Search & Index Analytics</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSyncIndex()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
          >
            <Database className="h-3.5 w-3.5" />
            Sync Pending Docs
          </button>
          <button
            type="button"
            onClick={() => void handleCompactIndex()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-300 hover:bg-violet-500/20"
          >
            <Layers className="h-3.5 w-3.5" />
            Compact Segments
          </button>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-4 py-2.5 text-sm text-rose-200">
          {error}
        </div>
      )}
      {actionMessage && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-4 py-2.5 text-sm text-emerald-200">
          {actionMessage}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs text-slate-400">Live Indexed Docs</div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-100">
            {data?.index?.liveDocuments ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Pending sync: {data?.corpus?.pendingIndexDocuments ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs text-slate-400">Active Segments</div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-100">
            {data?.index?.segmentCount ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Version: v{data?.index?.version ?? 0} | Tombstones: {data?.index?.tombstoneCount ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs text-slate-400">Search Queries</div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-100">
            {data?.search?.totalQueries ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Zero-result: {data?.search?.zeroResultQueries ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs text-slate-400">Avg Crawl Latency</div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-100">
            {data?.corpus?.avgCrawlDurationMs ?? 0} ms
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Failed attempts: {data?.corpus?.failedCrawlAttempts ?? 0}
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="mb-4 text-sm font-semibold text-slate-100">
            Search Latency Percentiles (ms)
          </h3>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={latencyChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="metric" stroke="#94a3b8" fontSize={12} />
                <YAxis stroke="#94a3b8" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    color: '#f1f5f9',
                  }}
                />
                <Bar dataKey="ms" fill="#38bdf8" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="mb-4 text-sm font-semibold text-slate-100">URL Frontier Distribution</h3>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={frontierChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="stage" stroke="#94a3b8" fontSize={12} />
                <YAxis stroke="#94a3b8" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    color: '#f1f5f9',
                  }}
                />
                <Bar dataKey="count" fill="#818cf8" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-100">Popular Queries</h3>
          {!data?.search?.popularQueries.length ? (
            <p className="text-xs text-slate-400">No search queries recorded yet.</p>
          ) : (
            <table className="w-full text-left text-xs text-slate-300">
              <thead>
                <tr className="border-b border-slate-800 text-slate-500">
                  <th className="py-1.5 pr-3">Query</th>
                  <th className="py-1.5 pr-3">Count</th>
                  <th className="py-1.5 pr-3">Avg ms</th>
                  <th className="py-1.5">Avg Results</th>
                </tr>
              </thead>
              <tbody>
                {data.search.popularQueries.map((q) => (
                  <tr key={q.query} className="border-b border-slate-800/50 font-mono">
                    <td className="py-1.5 pr-3 text-sky-300">{q.query}</td>
                    <td className="py-1.5 pr-3">{q.count}</td>
                    <td className="py-1.5 pr-3">{q.avgTookMs}</td>
                    <td className="py-1.5">{q.avgResults}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="mb-3 text-sm font-semibold text-slate-100">Zero-Result Queries</h3>
          {!data?.search?.zeroResultList.length ? (
            <p className="text-xs text-slate-400">No zero-result queries recorded.</p>
          ) : (
            <table className="w-full text-left text-xs text-slate-300">
              <thead>
                <tr className="border-b border-slate-800 text-slate-500">
                  <th className="py-1.5 pr-3">Query</th>
                  <th className="py-1.5 pr-3">Misses</th>
                  <th className="py-1.5">Last Seen</th>
                </tr>
              </thead>
              <tbody>
                {data.search.zeroResultList.map((z) => (
                  <tr key={z.query} className="border-b border-slate-800/50 font-mono">
                    <td className="py-1.5 pr-3 text-rose-300">{z.query}</td>
                    <td className="py-1.5 pr-3">{z.count}</td>
                    <td className="py-1.5 text-slate-400">
                      {new Date(z.lastSeenAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
