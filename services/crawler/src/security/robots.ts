export interface RobotsRules {
  allow: string[];
  disallow: string[];
  crawlDelayMs?: number;
}

export function parseRobotsTxt(content: string, userAgent = 'CrawlScopeBot'): RobotsRules {
  const lines = content.split(/\r?\n/);
  const targetAgent = userAgent.toLowerCase();

  let currentAgents: string[] = [];
  let inRuleBlock = false;

  const specific: RobotsRules = { allow: [], disallow: [] };
  const wildcard: RobotsRules = { allow: [], disallow: [] };

  const applyToTargets = (fn: (rules: RobotsRules) => void) => {
    for (const agent of currentAgents) {
      if (agent === targetAgent || targetAgent.startsWith(agent) && agent !== '*') {
        fn(specific);
      } else if (agent === '*') {
        fn(wildcard);
      }
    }
  };

  for (const rawLine of lines) {
    const hashIdx = rawLine.indexOf('#');
    const cleanLine = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!cleanLine) {
      inRuleBlock = false;
      continue;
    }

    const colonIdx = cleanLine.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }

    const directive = cleanLine.slice(0, colonIdx).trim().toLowerCase();
    const value = cleanLine.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      if (inRuleBlock) {
        currentAgents = [];
        inRuleBlock = false;
      }
      if (value) {
        currentAgents.push(value.toLowerCase());
      }
      continue;
    }

    inRuleBlock = true;
    if (currentAgents.length === 0) {
      continue;
    }

    if (directive === 'disallow') {
      if (value) {
        applyToTargets((r) => r.disallow.push(value));
      }
    } else if (directive === 'allow') {
      if (value) {
        applyToTargets((r) => r.allow.push(value));
      }
    } else if (directive === 'crawl-delay') {
      const sec = Number.parseFloat(value);
      if (!Number.isNaN(sec) && sec >= 0) {
        applyToTargets((r) => {
          r.crawlDelayMs = Math.round(sec * 1000);
        });
      }
    }
  }

  const hasSpecific =
    specific.allow.length > 0 ||
    specific.disallow.length > 0 ||
    specific.crawlDelayMs !== undefined;
  return hasSpecific ? specific : wildcard;
}

function ruleMatchesPath(pattern: string, pathWithQuery: string): boolean {
  if (pattern === '/') {
    return true;
  }
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const anchored = pattern.endsWith('$') ? `^${escaped.slice(0, -2)}$` : `^${escaped}`;
  return new RegExp(anchored).test(pathWithQuery);
}

export function isPathAllowedByRobots(rules: RobotsRules, urlString: string): boolean {
  let pathWithQuery = '/';
  try {
    const parsed = new URL(urlString);
    pathWithQuery = `${parsed.pathname}${parsed.search}`;
  } catch {
    return false;
  }

  let bestAllowLen = -1;
  for (const pattern of rules.allow) {
    if (ruleMatchesPath(pattern, pathWithQuery)) {
      bestAllowLen = Math.max(bestAllowLen, pattern.length);
    }
  }

  let bestDisallowLen = -1;
  for (const pattern of rules.disallow) {
    if (ruleMatchesPath(pattern, pathWithQuery)) {
      bestDisallowLen = Math.max(bestDisallowLen, pattern.length);
    }
  }

  if (bestDisallowLen === -1) {
    return true;
  }
  return bestAllowLen >= bestDisallowLen;
}

export class RobotsPolicyCache {
  private readonly cache = new Map<string, { rules: RobotsRules; fetchedAt: number }>();

  constructor(
    private readonly ttlMs = 300000,
    private readonly userAgent = 'CrawlScopeBot'
  ) {}

  async isAllowed(
    urlString: string,
    fetchRobotsText: (robotsUrl: string) => Promise<string | null>,
    nowMs = Date.now()
  ): Promise<boolean> {
    let origin: string;
    try {
      origin = new URL(urlString).origin;
    } catch {
      return false;
    }

    const cached = this.cache.get(origin);
    if (cached && nowMs - cached.fetchedAt < this.ttlMs) {
      return isPathAllowedByRobots(cached.rules, urlString);
    }

    const raw = await fetchRobotsText(`${origin}/robots.txt`).catch(() => null);
    const rules = raw ? parseRobotsTxt(raw, this.userAgent) : { allow: [], disallow: [] };
    this.cache.set(origin, { rules, fetchedAt: nowMs });
    return isPathAllowedByRobots(rules, urlString);
  }
}
