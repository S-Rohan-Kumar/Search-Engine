const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export function normalizeUrl(rawUrl: string, baseUrl?: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    return null;
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return null;
  }

  parsed.hash = '';
  parsed.username = '';
  parsed.password = '';
  parsed.hostname = parsed.hostname.toLowerCase();

  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }

  parsed.searchParams.sort();

  return parsed.toString();
}

export function isAllowedDomain(
  urlString: string,
  allowedDomains: string[],
  includeSubdomains = false
): boolean {
  if (allowedDomains.length === 0) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();

  return allowedDomains.some((rawDomain) => {
    const domain = rawDomain.trim().toLowerCase();
    if (!domain) {
      return false;
    }
    if (hostname === domain) {
      return true;
    }
    return includeSubdomains && hostname.endsWith(`.${domain}`);
  });
}
