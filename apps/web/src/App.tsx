import { useEffect, useState } from 'react';
import type { HealthStatus } from '@crawlscope/shared-types';
import { BarChart3, Compass, Search, Settings2 } from 'lucide-react';
import { apiClient } from './api';
import { AdminView } from './components/AdminView';
import { AnalyticsView } from './components/AnalyticsView';
import { SearchView } from './components/SearchView';

type ActiveTab = 'search' | 'admin' | 'analytics';

export function App() {
  const [tab, setTab] = useState<ActiveTab>('search');
  const [health, setHealth] = useState<HealthStatus | null>(null);

  useEffect(() => {
    apiClient
      .getHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  const healthBadgeColor =
    health?.status === 'healthy'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
      : health?.status === 'degraded'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-slate-700 bg-slate-900 text-slate-400';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
              <Compass className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-100">CrawlScope</h1>
              <p className="text-xs text-slate-400">Custom C++20 & TypeScript Search Engine</p>
            </div>
          </div>

          <nav className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('search')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                tab === 'search'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Search className="h-3.5 w-3.5" />
              Search
            </button>
            <button
              type="button"
              onClick={() => setTab('admin')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                tab === 'admin'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
              Crawler Admin
            </button>
            <button
              type="button"
              onClick={() => setTab('analytics')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                tab === 'analytics'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Analytics
            </button>
          </nav>

          <div className={`rounded-full border px-3 py-1 text-xs font-mono ${healthBadgeColor}`}>
            API: {health?.status ?? 'offline'}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8">
        {tab === 'search' && <SearchView />}
        {tab === 'admin' && <AdminView />}
        {tab === 'analytics' && <AnalyticsView />}
      </main>
    </div>
  );
}

export default App;
