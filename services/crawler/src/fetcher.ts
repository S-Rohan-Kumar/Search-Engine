import { isAllowedDomain, normalizeUrl } from './url.js';
import {
  resolveAndValidateHost,
  type ValidatedAddress,
} from './security/ssrf.js';

export type FetchFailureReason =
  | 'http_error'
  | 'timeout'
  | 'network_error'
  | 'unsupported_content_type'
  | 'response_too_large'
  | 'too_many_redirects'
  | 'invalid_redirect'
  | 'disallowed_redirect_domain'
  | 'ssrf_blocked';

export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  allowedDomains?: string[];
  includeSubdomains?: boolean;
  allowPrivateNetwork?: boolean;
  lookupFn?: (hostname: string) => Promise<ValidatedAddress[]>;
}

export type FetchResult =
  | {
      ok: true;
      url: string;
      finalUrl: string;
      status: number;
      contentType: string;
      html: string;
      durationMs: number;
    }
  | {
      ok: false;
      url: string;
      finalUrl: string;
      status?: number;
      reason: FetchFailureReason;
      error: string;
      durationMs: number;
    };

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const ALLOWED_MIME_TYPES = new Set(['text/html', 'application/xhtml+xml']);

function parseMimeType(headerValue: string | null): string {
  if (!headerValue) {
    return '';
  }
  return headerValue.split(';')[0]?.trim().toLowerCase() ?? '';
}

async function readBodyWithLimit(
  response: Response,
  maxBytes: number
): Promise<{ ok: true; html: string } | { ok: false; error: string }> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (!Number.isNaN(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel();
      return {
        ok: false,
        error: `Content-Length ${declaredLength} exceeds limit of ${maxBytes} bytes`,
      };
    }
  }

  if (!response.body) {
    return { ok: true, html: '' };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return {
          ok: false,
          error: `Response body exceeded limit of ${maxBytes} bytes`,
        };
      }
      chunks.push(value);
    }
  }

  const combined = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return { ok: true, html: combined.toString('utf-8') };
}

export async function fetchPage(url: string, options: FetchOptions = {}): Promise<FetchResult> {
  const timeoutMs = options.timeoutMs ?? 10000;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 5;
  const userAgent = options.userAgent ?? 'CrawlScopeBot/0.1';
  const includeSubdomains = options.includeSubdomains ?? false;
  const allowPrivateNetwork = options.allowPrivateNetwork ?? false;

  const startTime = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let currentUrl = url;
  const visitedRedirects = new Set<string>([url]);

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      let parsedCurrent: URL;
      try {
        parsedCurrent = new URL(currentUrl);
      } catch {
        return {
          ok: false,
          url,
          finalUrl: currentUrl,
          reason: 'invalid_redirect',
          error: `Invalid URL: ${currentUrl}`,
          durationMs: Date.now() - startTime,
        };
      }

      try {
        await resolveAndValidateHost(parsedCurrent.hostname, {
          allowPrivateNetwork,
          lookupFn: options.lookupFn,
        });
      } catch (ssrfErr) {
        return {
          ok: false,
          url,
          finalUrl: currentUrl,
          reason: 'ssrf_blocked',
          error: ssrfErr instanceof Error ? ssrfErr.message : String(ssrfErr),
          durationMs: Date.now() - startTime,
        };
      }

      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': userAgent,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        },
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) {
          return {
            ok: false,
            url,
            finalUrl: currentUrl,
            status: response.status,
            reason: 'invalid_redirect',
            error: `Redirect status ${response.status} missing Location header`,
            durationMs: Date.now() - startTime,
          };
        }

        const nextUrl = normalizeUrl(location, currentUrl);
        if (!nextUrl) {
          return {
            ok: false,
            url,
            finalUrl: currentUrl,
            status: response.status,
            reason: 'invalid_redirect',
            error: `Invalid redirect target: ${location}`,
            durationMs: Date.now() - startTime,
          };
        }

        if (
          options.allowedDomains &&
          !isAllowedDomain(nextUrl, options.allowedDomains, includeSubdomains)
        ) {
          return {
            ok: false,
            url,
            finalUrl: nextUrl,
            status: response.status,
            reason: 'disallowed_redirect_domain',
            error: `Redirect target ${nextUrl} is outside allowed domains`,
            durationMs: Date.now() - startTime,
          };
        }

        if (visitedRedirects.has(nextUrl) || hop === maxRedirects) {
          return {
            ok: false,
            url,
            finalUrl: nextUrl,
            status: response.status,
            reason: 'too_many_redirects',
            error: `Exceeded max redirects (${maxRedirects}) or hit redirect loop`,
            durationMs: Date.now() - startTime,
          };
        }

        visitedRedirects.add(nextUrl);
        currentUrl = nextUrl;
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel();
        return {
          ok: false,
          url,
          finalUrl: currentUrl,
          status: response.status,
          reason: 'http_error',
          error: `HTTP ${response.status} ${response.statusText}`,
          durationMs: Date.now() - startTime,
        };
      }

      const mimeType = parseMimeType(response.headers.get('content-type'));
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        await response.body?.cancel();
        return {
          ok: false,
          url,
          finalUrl: currentUrl,
          status: response.status,
          reason: 'unsupported_content_type',
          error: `Unsupported Content-Type: ${mimeType || 'unknown'}`,
          durationMs: Date.now() - startTime,
        };
      }

      const bodyResult = await readBodyWithLimit(response, maxBytes);
      if (!bodyResult.ok) {
        return {
          ok: false,
          url,
          finalUrl: currentUrl,
          status: response.status,
          reason: 'response_too_large',
          error: bodyResult.error,
          durationMs: Date.now() - startTime,
        };
      }

      return {
        ok: true,
        url,
        finalUrl: currentUrl,
        status: response.status,
        contentType: mimeType,
        html: bodyResult.html,
        durationMs: Date.now() - startTime,
      };
    }

    return {
      ok: false,
      url,
      finalUrl: currentUrl,
      reason: 'too_many_redirects',
      error: `Exceeded max redirects (${maxRedirects})`,
      durationMs: Date.now() - startTime,
    };
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      url,
      finalUrl: currentUrl,
      reason: isAbort ? 'timeout' : 'network_error',
      error: isAbort
        ? `Request timed out after ${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : String(err),
      durationMs: Date.now() - startTime,
    };
  } finally {
    clearTimeout(timer);
  }
}
