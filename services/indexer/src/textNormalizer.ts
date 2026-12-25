const ZERO_WIDTH_REGEX = /[\u200B-\u200D\uFEFF]/g;
const WHITESPACE_REGEX = /\s+/g;
const TOKEN_REGEX = /[\p{L}\p{N}]+/gu;

export function normalizeUnicodeText(raw: string): string {
  if (!raw) {
    return '';
  }
  return raw
    .normalize('NFKC')
    .replace(ZERO_WIDTH_REGEX, '')
    .replace(WHITESPACE_REGEX, ' ')
    .trim();
}

export function tokenizeText(raw: string): string[] {
  const normalized = normalizeUnicodeText(raw).toLowerCase();
  if (!normalized) {
    return [];
  }
  return normalized.match(TOKEN_REGEX) ?? [];
}
