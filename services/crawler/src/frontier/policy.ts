export function computePriorityScore(priority: number, seq: number): number {
  return priority + seq * 1e-9;
}

export function computeBackoffMs(
  retryCount: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitterRatio = 0.2,
  randomFn: () => number = Math.random
): number {
  const exponent = Math.max(0, retryCount - 1);
  const rawDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, exponent));
  const clampedRatio = Math.max(0, Math.min(1, jitterRatio));
  const jitterSpan = rawDelay * clampedRatio;
  const jitterOffset = (randomFn() * 2 - 1) * jitterSpan;
  return Math.max(0, Math.round(rawDelay + jitterOffset));
}

export function extractDomain(normalizedUrl: string): string {
  const parsed = new URL(normalizedUrl);
  return parsed.hostname.toLowerCase();
}
