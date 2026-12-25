import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import readline from 'node:readline';

export interface SearchEngineHit {
  documentId: number;
  url: string;
  title: string;
  fetchedAt: number;
  score: number;
  explanation?: {
    totalScore: number;
    bodyScore: number;
    titleScore: number;
    headingsScore: number;
    pagerankScore: number;
    terms: Array<{
      term: string;
      field: string;
      tf: number;
      df: number;
      idf: number;
      docLength: number;
      avgDocLength: number;
      score: number;
    }>;
  };
}

export interface IndexStats {
  version: number;
  segmentCount: number;
  liveDocuments: number;
  tombstoneCount: number;
  retiredPendingCount: number;
}

export interface SearchEngineQueryInput {
  query: string;
  offset?: number;
  limit?: number;
  domainFilter?: string;
  minFetchedAt?: number;
  maxFetchedAt?: number;
  rankingMode?: 'doc_id' | 'tf_idf' | 'bm25' | 'bm25_combined';
  includeExplanation?: boolean;
}

export interface SearchEngineQueryOutput {
  totalResults: number;
  tookUs: number;
  hits: SearchEngineHit[];
}

export interface IndexDocumentPayload {
  docId: number;
  url: string;
  title: string;
  content: string;
  fetchedAt?: number;
  headings?: string;
}

export interface SearchEngineClient {
  search(input: SearchEngineQueryInput): Promise<SearchEngineQueryOutput>;
  indexDocuments(docs: IndexDocumentPayload[]): Promise<{ version: number; stats: IndexStats }>;
  deleteDocuments(docIds: number[]): Promise<{ version: number; stats: IndexStats }>;
  compact(): Promise<{ version: number; retiredCount: number; stats: IndexStats }>;
  getStats(): Promise<IndexStats>;
  close(): Promise<void>;
}

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

export class CppSearchClient implements SearchEngineClient {
  private process: ChildProcessWithoutNullStreams | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly binaryPath: string,
    private readonly indexDir: string
  ) {}

  private ensureProcess(): ChildProcessWithoutNullStreams {
    if (this.process && !this.process.killed && this.process.exitCode === null) {
      return this.process;
    }

    const child = spawn(this.binaryPath, ['--index-dir', this.indexDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      if (!line.trim()) {
        return;
      }
      try {
        const msg = JSON.parse(line) as Record<string, unknown>;
        const id = typeof msg.id === 'string' ? msg.id : '';
        const pendingReq = this.pending.get(id);
        if (!pendingReq) {
          return;
        }
        this.pending.delete(id);
        if (msg.ok === true) {
          pendingReq.resolve(msg);
        } else {
          pendingReq.reject(
            new Error(typeof msg.error === 'string' ? msg.error : 'Search engine error')
          );
        }
      } catch (err) {
        for (const [, pendingReq] of this.pending) {
          pendingReq.reject(err instanceof Error ? err : new Error(String(err)));
        }
        this.pending.clear();
      }
    });

    child.on('exit', (code) => {
      this.process = null;
      for (const [, pendingReq] of this.pending) {
        pendingReq.reject(new Error(`Search server exited with code ${code ?? 'unknown'}`));
      }
      this.pending.clear();
    });

    child.on('error', (err) => {
      this.process = null;
      for (const [, pendingReq] of this.pending) {
        pendingReq.reject(err);
      }
      this.pending.clear();
    });

    this.process = child;
    return child;
  }

  private sendCommand(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const task = async (): Promise<Record<string, unknown>> => {
      const id = crypto.randomUUID();
      const child = this.ensureProcess();

      return new Promise<Record<string, unknown>>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        const line = `${JSON.stringify({ id, ...payload })}\n`;
        child.stdin.write(line, (err) => {
          if (err) {
            this.pending.delete(id);
            reject(err);
          }
        });
      });
    };

    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async search(input: SearchEngineQueryInput): Promise<SearchEngineQueryOutput> {
    const res = await this.sendCommand({
      op: 'search',
      ...input,
    });
    return {
      totalResults: Number(res.totalResults ?? 0),
      tookUs: Number(res.tookUs ?? 0),
      hits: (res.hits as SearchEngineHit[]) ?? [],
    };
  }

  async indexDocuments(
    docs: IndexDocumentPayload[]
  ): Promise<{ version: number; stats: IndexStats }> {
    const res = await this.sendCommand({
      op: 'index',
      docs,
    });
    return {
      version: Number(res.version ?? 0),
      stats: res.stats as IndexStats,
    };
  }

  async deleteDocuments(docIds: number[]): Promise<{ version: number; stats: IndexStats }> {
    const res = await this.sendCommand({
      op: 'delete',
      docIds,
    });
    return {
      version: Number(res.version ?? 0),
      stats: res.stats as IndexStats,
    };
  }

  async compact(): Promise<{ version: number; retiredCount: number; stats: IndexStats }> {
    const res = await this.sendCommand({ op: 'compact' });
    return {
      version: Number(res.version ?? 0),
      retiredCount: Number(res.retiredCount ?? 0),
      stats: res.stats as IndexStats,
    };
  }

  async getStats(): Promise<IndexStats> {
    const res = await this.sendCommand({ op: 'stats' });
    return res.stats as IndexStats;
  }

  async close(): Promise<void> {
    if (this.process) {
      this.process.stdin.end();
      this.process.kill();
      this.process = null;
    }
  }
}
