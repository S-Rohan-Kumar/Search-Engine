export interface FrontierKeys {
  dedup: string;
  pending: string;
  processing: string;
  retry: string;
  completed: string;
  failed: string;
  dlq: string;
  domainNextAllowed: string;
  domainInflight: string;
  workers: string;
  meta: string;
  seq: string;
}

export function buildFrontierKeys(prefix = 'frontier'): FrontierKeys {
  const cleanPrefix = prefix.replace(/:+$/, '') || 'frontier';
  return {
    dedup: `${cleanPrefix}:dedup`,
    pending: `${cleanPrefix}:pending`,
    processing: `${cleanPrefix}:processing`,
    retry: `${cleanPrefix}:retry`,
    completed: `${cleanPrefix}:completed`,
    failed: `${cleanPrefix}:failed`,
    dlq: `${cleanPrefix}:dlq`,
    domainNextAllowed: `${cleanPrefix}:domain:next_allowed`,
    domainInflight: `${cleanPrefix}:domain:inflight`,
    workers: `${cleanPrefix}:workers`,
    meta: `${cleanPrefix}:meta`,
    seq: `${cleanPrefix}:seq`,
  };
}
