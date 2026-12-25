import { describe, expect, it } from 'vitest';
import { MetricsRegistry, redactSensitiveFields } from '../src/index.js';

describe('MetricsRegistry', () => {
  it('renders Prometheus counters, gauges, and histograms in exposition format', () => {
    const reg = new MetricsRegistry();
    const reqs = reg.counter('crawlscope_search_requests_total', 'Total search requests');
    const pending = reg.gauge('crawlscope_frontier_pending', 'Pending frontier URLs');
    const latency = reg.histogram('crawlscope_search_duration_ms', 'Search duration', [5, 20]);

    reqs.inc(1, { mode: 'bm25' });
    reqs.inc(2, { mode: 'bm25' });
    pending.set(42);
    latency.observe(3.5);
    latency.observe(15.0);

    const output = reg.renderPrometheus();
    expect(output).toContain('# TYPE crawlscope_search_requests_total counter');
    expect(output).toContain('crawlscope_search_requests_total{mode="bm25"} 3');
    expect(output).toContain('crawlscope_frontier_pending 42');
    expect(output).toContain('crawlscope_search_duration_ms_bucket{le="5"} 1');
    expect(output).toContain('crawlscope_search_duration_ms_bucket{le="20"} 2');
    expect(output).toContain('crawlscope_search_duration_ms_bucket{le="+Inf"} 2');
    expect(output).toContain('crawlscope_search_duration_ms_sum 18.5');
  });
});

describe('redactSensitiveFields', () => {
  it('redacts secret keys and credentials in URLs', () => {
    const clean = redactSensitiveFields({
      apiKey: 'secret-123',
      password: 'pw',
      databaseUrl: 'postgresql://user:pass@localhost:5433/crawlscope',
      url: 'https://react.dev/learn',
    });

    expect(clean.apiKey).toBe('[REDACTED]');
    expect(clean.password).toBe('[REDACTED]');
    expect(clean.databaseUrl).toBe('postgresql://[REDACTED]@localhost:5433/crawlscope');
    expect(clean.url).toBe('https://react.dev/learn');
  });
});
