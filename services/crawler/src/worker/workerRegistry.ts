import type { Redis } from 'ioredis';

export type WorkerState = 'running' | 'stopping' | 'stopped';

export interface WorkerStatusRecord {
  workerId: string;
  pid: number;
  status: WorkerState;
  activeTasks: number;
  completedCount: number;
  failedCount: number;
  startedAt: number;
  lastHeartbeatAt: number;
}

export class WorkerRegistry {
  constructor(
    private readonly redis: Redis,
    private readonly workersKey: string
  ) {}

  async heartbeat(record: WorkerStatusRecord): Promise<void> {
    await this.redis.hset(this.workersKey, record.workerId, JSON.stringify(record));
  }

  async remove(workerId: string): Promise<void> {
    await this.redis.hdel(this.workersKey, workerId);
  }

  async listWorkers(): Promise<WorkerStatusRecord[]> {
    const raw = await this.redis.hgetall(this.workersKey);
    return Object.values(raw).map((entry) => JSON.parse(entry) as WorkerStatusRecord);
  }
}
