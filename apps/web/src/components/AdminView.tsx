import { useEffect, useState, type FormEvent } from 'react';
import type { WebsiteConfig } from '@crawlscope/shared-types';
import {
  Activity,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
} from 'lucide-react';
import { apiClient, type AnalyticsPayload, type CrawlJob } from '../api';

export function AdminView() {
  const [websites, setWebsites] = useState<WebsiteConfig[]>([]);
  const [jobs, setJobs] = useState<CrawlJob[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [allowedDomains, setAllowedDomains] = useState('');
  const [seedUrls, setSeedUrls] = useState('');
  const [maxDepth, setMaxDepth] = useState(3);
  const [maxPages, setMaxPages] = useState(200);
  const [maxConcurrency, setMaxConcurrency] = useState(2);

  async function refreshAll() {
    setLoading(true);
    setError(null);
    try {
      const [sitesRes, jobsRes, analyticsRes] = await Promise.all([
        apiClient.listWebsites(),
        apiClient.listCrawls(),
        apiClient.getAnalytics(),
      ]);
      setWebsites(sitesRes.websites);
      setJobs(jobsRes.jobs);
      setAnalytics(analyticsRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin state');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshAll();
  }, []);

  async function handleAddWebsite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    try {
      await apiClient.createWebsite({
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        allowedDomains: allowedDomains
          .split(',')
          .map((d) => d.trim())
          .filter(Boolean),
        seedUrls: seedUrls
          .split('\n')
          .map((u) => u.trim())
          .filter(Boolean),
        maxDepth,
        maxPages,
        maxConcurrencyPerDomain: maxConcurrency,
      });
      setName('');
      setBaseUrl('');
      setAllowedDomains('');
      setSeedUrls('');
      setNotice('Website added.');
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add website');
    }
  }

  async function handleStartCrawl(websiteId: string) {
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.startCrawl(websiteId);
      setNotice(`Crawl started (${res.seededCount} new seed URLs queued).`);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start crawl');
    }
  }

  async function handleJobAction(id: string, action: 'pause' | 'resume' | 'cancel') {
    setError(null);
    try {
      if (action === 'pause') await apiClient.pauseCrawl(id);
      if (action === 'resume') await apiClient.resumeCrawl(id);
      if (action === 'cancel') await apiClient.cancelCrawl(id);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} job`);
    }
  }

  async function handleDeleteWebsite(id: string) {
    setError(null);
    try {
      await apiClient.deleteWebsite(id);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete website');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-100">Crawler & Website Administration</h2>
        <button
          type="button"
          onClick={() => void refreshAll()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-4 py-2.5 text-sm text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-4 py-2.5 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      {analytics?.frontier && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          {[
            ['Pending', analytics.frontier.pending],
            ['Processing', analytics.frontier.processing],
            ['Retry Wait', analytics.frontier.retryWait],
            ['Completed', analytics.frontier.completed],
            ['Failed', analytics.frontier.failed],
            ['Dedup Set', analytics.frontier.dedup],
          ].map(([label, value]) => (
            <div
              key={String(label)}
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
            >
              <div className="text-xs text-slate-400">{label}</div>
              <div className="mt-1 text-xl font-bold font-mono text-slate-100">{value}</div>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleAddWebsite}
          className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-5"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Plus className="h-4 w-4 text-sky-400" />
            Add Target Website
          </div>

          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name (e.g. React Documentation)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
          />
          <input
            type="url"
            required
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="Base URL (https://react.dev)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
          />
          <input
            type="text"
            required
            value={allowedDomains}
            onChange={(e) => setAllowedDomains(e.target.value)}
            placeholder="Allowed domains (comma-separated)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
          />
          <textarea
            required
            rows={3}
            value={seedUrls}
            onChange={(e) => setSeedUrls(e.target.value)}
            placeholder="Seed URLs (one per line)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
          />

          <div className="grid grid-cols-3 gap-2 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Max Depth</span>
              <input
                type="number"
                min={0}
                max={20}
                value={maxDepth}
                onChange={(e) => setMaxDepth(Number(e.target.value))}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Max Pages</span>
              <input
                type="number"
                min={1}
                value={maxPages}
                onChange={(e) => setMaxPages(Number(e.target.value))}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Domain Concurrency</span>
              <input
                type="number"
                min={1}
                max={10}
                value={maxConcurrency}
                onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100"
              />
            </label>
          </div>

          <button
            type="submit"
            className="w-full rounded-lg bg-sky-500 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
          >
            Save Website
          </button>
        </form>

        <div className="space-y-4 lg:col-span-2">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-100">Configured Websites</h3>
            {websites.length === 0 ? (
              <p className="text-xs text-slate-400">No websites configured yet.</p>
            ) : (
              <div className="space-y-2.5">
                {websites.map((site) => (
                  <div
                    key={site.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3"
                  >
                    <div>
                      <div className="text-sm font-medium text-slate-100">{site.name}</div>
                      <div className="text-xs text-slate-400">
                        {site.baseUrl} | depth {site.maxDepth} | pages {site.maxPages}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleStartCrawl(site.id)}
                        className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/30"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Start Crawl
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteWebsite(site.id)}
                        className="rounded p-1.5 text-slate-400 hover:bg-rose-950 hover:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-100">Crawl Jobs</h3>
            {jobs.length === 0 ? (
              <p className="text-xs text-slate-400">No crawl jobs started yet.</p>
            ) : (
              <div className="space-y-2">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs"
                  >
                    <div>
                      <span className="font-mono text-slate-300">{job.id.slice(0, 8)}</span>
                      <span className="ml-2 rounded bg-slate-800 px-2 py-0.5 font-medium text-sky-300">
                        {job.status}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {job.status === 'RUNNING' && (
                        <button
                          type="button"
                          onClick={() => void handleJobAction(job.id, 'pause')}
                          className="inline-flex items-center gap-1 rounded border border-amber-500/30 px-2 py-1 text-amber-300 hover:bg-amber-500/10"
                        >
                          <Pause className="h-3 w-3" />
                          Pause
                        </button>
                      )}
                      {job.status === 'PAUSED' && (
                        <button
                          type="button"
                          onClick={() => void handleJobAction(job.id, 'resume')}
                          className="inline-flex items-center gap-1 rounded border border-emerald-500/30 px-2 py-1 text-emerald-300 hover:bg-emerald-500/10"
                        >
                          <Play className="h-3 w-3" />
                          Resume
                        </button>
                      )}
                      {job.status !== 'CANCELLED' && job.status !== 'COMPLETED' && (
                        <button
                          type="button"
                          onClick={() => void handleJobAction(job.id, 'cancel')}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/30 px-2 py-1 text-rose-300 hover:bg-rose-500/10"
                        >
                          <Square className="h-3 w-3" />
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Activity className="h-4 w-4 text-emerald-400" />
              Active Workers
            </div>
            {!analytics?.workers || analytics.workers.length === 0 ? (
              <p className="text-xs text-slate-400">No active crawler workers registered.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-300">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-500">
                      <th className="py-1.5 pr-3">Worker</th>
                      <th className="py-1.5 pr-3">Status</th>
                      <th className="py-1.5 pr-3">Active</th>
                      <th className="py-1.5 pr-3">Done</th>
                      <th className="py-1.5">Failed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.workers.map((w) => (
                      <tr key={w.workerId} className="border-b border-slate-800/50 font-mono">
                        <td className="py-1.5 pr-3 text-sky-300">{w.workerId}</td>
                        <td className="py-1.5 pr-3">{w.status}</td>
                        <td className="py-1.5 pr-3">{w.activeTasks}</td>
                        <td className="py-1.5 pr-3">{w.completedCount}</td>
                        <td className="py-1.5">{w.failedCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
