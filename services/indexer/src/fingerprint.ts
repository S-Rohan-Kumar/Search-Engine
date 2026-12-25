import crypto from 'node:crypto';

const FNV_OFFSET_BASIS_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

export function computeContentHash(normalizedText: string): string {
  return crypto.createHash('sha256').update(normalizedText, 'utf-8').digest('hex');
}

function fnv1a64(token: string): bigint {
  let hash = FNV_OFFSET_BASIS_64;
  const bytes = Buffer.from(token, 'utf-8');
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME_64) & MASK_64;
  }
  return hash;
}

export function computeSimHash(tokens: string[]): string {
  if (tokens.length === 0) {
    return '0000000000000000';
  }

  const termWeights = new Map<string, number>();
  for (const token of tokens) {
    termWeights.set(token, (termWeights.get(token) ?? 0) + 1);
  }

  const bitScores = new Int32Array(64);

  for (const [token, weight] of termWeights.entries()) {
    const hash = fnv1a64(token);
    for (let bit = 0; bit < 64; bit++) {
      if (((hash >> BigInt(bit)) & 1n) === 1n) {
        bitScores[bit] += weight;
      } else {
        bitScores[bit] -= weight;
      }
    }
  }

  let fingerprint = 0n;
  for (let bit = 0; bit < 64; bit++) {
    if (bitScores[bit] > 0) {
      fingerprint |= 1n << BigInt(bit);
    }
  }

  return fingerprint.toString(16).padStart(16, '0');
}

export function hammingDistanceHex(hashA: string, hashB: string): number {
  const a = BigInt(`0x${hashA}`);
  const b = BigInt(`0x${hashB}`);
  let xor = a ^ b;
  let distance = 0;
  while (xor > 0n) {
    distance += Number(xor & 1n);
    xor >>= 1n;
  }
  return distance;
}

export function isNearDuplicate(
  hashA: string,
  hashB: string,
  maxHammingDistance = 3
): boolean {
  return hammingDistanceHex(hashA, hashB) <= maxHammingDistance;
}
