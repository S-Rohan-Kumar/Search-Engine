function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const IGNORED_QUERY_TERMS = new Set(['and', 'or', 'not']);

export function extractHighlightTerms(query: string): string[] {
  const cleaned = query
    .replace(/\b(?:site|domain):[^\s)]+/gi, ' ')
    .replace(/["()]/g, ' ');
  const rawTokens = cleaned
    .split(/\s+/)
    .map((t) => t.replace(/^-+/, '').trim())
    .filter((t) => t.length >= 2 && !IGNORED_QUERY_TERMS.has(t.toLowerCase()));

  return Array.from(new Set(rawTokens));
}

export function buildHighlightedSnippet(
  content: string,
  query: string,
  maxLength = 220
): string {
  const clean = content.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return '';
  }

  const terms = extractHighlightTerms(query);
  let startIdx = 0;

  if (terms.length > 0) {
    const lower = clean.toLowerCase();
    let earliest = -1;
    for (const term of terms) {
      const idx = lower.indexOf(term.toLowerCase());
      if (idx !== -1 && (earliest === -1 || idx < earliest)) {
        earliest = idx;
      }
    }
    if (earliest > 40) {
      startIdx = Math.max(0, earliest - 40);
      const nextSpace = clean.indexOf(' ', startIdx);
      if (nextSpace !== -1 && nextSpace < earliest) {
        startIdx = nextSpace + 1;
      }
    }
  }

  const endIdx = Math.min(clean.length, startIdx + maxLength);
  let windowText = clean.slice(startIdx, endIdx);
  if (endIdx < clean.length) {
    const lastSpace = windowText.lastIndexOf(' ');
    if (lastSpace > maxLength * 0.6) {
      windowText = windowText.slice(0, lastSpace);
    }
  }

  let escaped = escapeHtml(windowText);
  if (terms.length > 0) {
    const pattern = terms
      .sort((a, b) => b.length - a.length)
      .map((t) => escapeRegExp(escapeHtml(t)))
      .join('|');
    const regex = new RegExp(`(${pattern})`, 'gi');
    escaped = escaped.replace(regex, '<mark>$1</mark>');
  }

  const prefix = startIdx > 0 ? '... ' : '';
  const suffix = endIdx < clean.length ? ' ...' : '';
  return `${prefix}${escaped}${suffix}`;
}
