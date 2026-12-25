import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AppConfig {
  nodeEnv: string;
  logLevel: LogLevel;
  api: {
    port: number;
    host: string;
  };
  postgres: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    url: string;
  };
  redis: {
    host: string;
    port: number;
    url: string;
  };
}

function parsePort(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function parseLogLevel(value: string | undefined): LogLevel {
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') {
    return value;
  }
  return 'info';
}

export function loadConfig(): AppConfig {
  const pgHost = process.env.POSTGRES_HOST || 'localhost';
  const pgPort = parsePort(process.env.POSTGRES_PORT, 5433);
  const pgDb = process.env.POSTGRES_DB || 'crawlscope';
  const pgUser = process.env.POSTGRES_USER || 'crawlscope_user';
  const pgPassword = process.env.POSTGRES_PASSWORD || 'crawlscope_secret';
  const redisHost = process.env.REDIS_HOST || 'localhost';
  const redisPort = parsePort(process.env.REDIS_PORT, 6379);

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    logLevel: parseLogLevel(process.env.LOG_LEVEL),
    api: {
      port: parsePort(process.env.API_PORT, 4000),
      host: process.env.API_HOST || '0.0.0.0',
    },
    postgres: {
      host: pgHost,
      port: pgPort,
      database: pgDb,
      user: pgUser,
      password: pgPassword,
      url:
        process.env.DATABASE_URL ||
        `postgresql://${pgUser}:${pgPassword}@${pgHost}:${pgPort}/${pgDb}`,
    },
    redis: {
      host: redisHost,
      port: redisPort,
      url: process.env.REDIS_URL || `redis://${redisHost}:${redisPort}`,
    },
  };
}

const LOG_WEIGHTS: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface Logger {
  debug: (message: string, meta?: Record<string, unknown>) => void;
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

export {
  CounterMetric,
  GaugeMetric,
  HistogramMetric,
  MetricsRegistry,
  type MetricLabels,
} from './metrics.js';

const SENSITIVE_KEY_PATTERN = /(password|secret|token|apiKey|authorization|cookie)/i;

export function redactSensitiveFields(
  meta: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!meta) {
    return {};
  }
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (typeof val === 'string' && val.includes('://') && val.includes('@')) {
      clean[key] = val.replace(/:\/\/[^@]+@/, '://[REDACTED]@');
    } else {
      clean[key] = val;
    }
  }
  return clean;
}

export function createLogger(service: string, minLevel: LogLevel = 'info'): Logger {
  const write = (level: LogLevel, message: string, meta?: Record<string, unknown>) => {
    if (LOG_WEIGHTS[level] < LOG_WEIGHTS[minLevel]) {
      return;
    }
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service,
      message,
      ...redactSensitiveFields(meta),
    };
    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    debug: (message, meta) => write('debug', message, meta),
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
  };
}
