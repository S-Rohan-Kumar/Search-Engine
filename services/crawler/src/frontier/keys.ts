export interface FrontierKeys {
  dedup: string;
  pending: string;
  processing: string;
  retry: string;
  completed: string;
  failed: string;
  domainNextAllowed: string;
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
    domainNextAllowed: `${cleanPrefix}:domain:next_allowed`,
    meta: `${cleanPrefix}:meta`,
    seq: `${cleanPrefix}:seq`,
  };
}
