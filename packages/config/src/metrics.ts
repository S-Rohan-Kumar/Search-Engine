export type MetricLabels = Record<string, string>;

function formatLabels(labels?: MetricLabels): string {
  if (!labels) {
    return '';
  }
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) {
    return '';
  }
  const parts = entries.map(
    ([k, v]) => `${k}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  );
  return `{${parts.join(',')}}`;
}

function labelKey(labels?: MetricLabels): string {
  return formatLabels(labels);
}

export class CounterMetric {
  private readonly values = new Map<string, number>();

  constructor(
    readonly name: string,
    readonly help: string
  ) {}

  inc(value = 1, labels?: MetricLabels): void {
    const key = labelKey(labels);
    this.values.set(key, (this.values.get(key) ?? 0) + value);
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    if (this.values.size === 0) {
      lines.push(`${this.name} 0`);
    } else {
      for (const [lbls, val] of this.values.entries()) {
        lines.push(`${this.name}${lbls} ${val}`);
      }
    }
    return lines.join('\n');
  }
}

export class GaugeMetric {
  private readonly values = new Map<string, number>();

  constructor(
    readonly name: string,
    readonly help: string
  ) {}

  set(value: number, labels?: MetricLabels): void {
    this.values.set(labelKey(labels), value);
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} gauge`];
    if (this.values.size === 0) {
      lines.push(`${this.name} 0`);
    } else {
      for (const [lbls, val] of this.values.entries()) {
        lines.push(`${this.name}${lbls} ${val}`);
      }
    }
    return lines.join('\n');
  }
}

interface HistogramBucketData {
  counts: number[];
  sum: number;
  count: number;
}

export class HistogramMetric {
  private readonly buckets: number[];
  private readonly series = new Map<string, HistogramBucketData>();

  constructor(
    readonly name: string,
    readonly help: string,
    buckets: number[] = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 5000]
  ) {
    this.buckets = [...buckets].sort((a, b) => a - b);
  }

  observe(value: number, labels?: MetricLabels): void {
    const key = labelKey(labels);
    let data = this.series.get(key);
    if (!data) {
      data = {
        counts: new Array<number>(this.buckets.length).fill(0),
        sum: 0,
        count: 0,
      };
      this.series.set(key, data);
    }
    data.sum += value;
    data.count += 1;
    for (let i = 0; i < this.buckets.length; i++) {
      if (value <= this.buckets[i]) {
        data.counts[i] += 1;
      }
    }
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    if (this.series.size === 0) {
      for (const b of this.buckets) {
        lines.push(`${this.name}_bucket{le="${b}"} 0`);
      }
      lines.push(`${this.name}_bucket{le="+Inf"} 0`);
      lines.push(`${this.name}_sum 0`);
      lines.push(`${this.name}_count 0`);
      return lines.join('\n');
    }

    for (const [lbls, data] of this.series.entries()) {
      const inner = lbls ? lbls.slice(1, -1) : '';
      const prefix = inner ? `${inner},` : '';
      for (let i = 0; i < this.buckets.length; i++) {
        lines.push(`${this.name}_bucket{${prefix}le="${this.buckets[i]}"} ${data.counts[i]}`);
      }
      lines.push(`${this.name}_bucket{${prefix}le="+Inf"} ${data.count}`);
      lines.push(`${this.name}_sum${lbls} ${data.sum}`);
      lines.push(`${this.name}_count${lbls} ${data.count}`);
    }
    return lines.join('\n');
  }
}

export class MetricsRegistry {
  private readonly counters = new Map<string, CounterMetric>();
  private readonly gauges = new Map<string, GaugeMetric>();
  private readonly histograms = new Map<string, HistogramMetric>();

  counter(name: string, help: string): CounterMetric {
    let metric = this.counters.get(name);
    if (!metric) {
      metric = new CounterMetric(name, help);
      this.counters.set(name, metric);
    }
    return metric;
  }

  gauge(name: string, help: string): GaugeMetric {
    let metric = this.gauges.get(name);
    if (!metric) {
      metric = new GaugeMetric(name, help);
      this.gauges.set(name, metric);
    }
    return metric;
  }

  histogram(name: string, help: string, buckets?: number[]): HistogramMetric {
    let metric = this.histograms.get(name);
    if (!metric) {
      metric = new HistogramMetric(name, help, buckets);
      this.histograms.set(name, metric);
    }
    return metric;
  }

  renderPrometheus(): string {
    const blocks: string[] = [];
    for (const c of this.counters.values()) blocks.push(c.render());
    for (const g of this.gauges.values()) blocks.push(g.render());
    for (const h of this.histograms.values()) blocks.push(h.render());
    return `${blocks.join('\n\n')}\n`;
  }
}
