import dns from 'node:dns';
import net from 'node:net';

export interface SsrfValidationOptions {
  allowPrivateNetwork?: boolean;
  lookupFn?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

export interface ValidatedAddress {
  address: string;
  family: number;
}

function ipv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const num = Number.parseInt(part, 10);
    if (num < 0 || num > 255) {
      return null;
    }
    value = (value << 8) | num;
  }
  return value >>> 0;
}

function inIpv4Cidr(ipNum: number, baseStr: string, prefixLen: number): boolean {
  const base = ipv4ToUint32(baseStr);
  if (base === null) {
    return false;
  }
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipNum & mask) === (base & mask);
}

export function isBlockedIpv4(ip: string): boolean {
  const num = ipv4ToUint32(ip);
  if (num === null) {
    return true;
  }
  return (
    inIpv4Cidr(num, '0.0.0.0', 8) ||
    inIpv4Cidr(num, '10.0.0.0', 8) ||
    inIpv4Cidr(num, '100.64.0.0', 10) ||
    inIpv4Cidr(num, '127.0.0.0', 8) ||
    inIpv4Cidr(num, '169.254.0.0', 16) ||
    inIpv4Cidr(num, '172.16.0.0', 12) ||
    inIpv4Cidr(num, '192.0.0.0', 24) ||
    inIpv4Cidr(num, '192.0.2.0', 24) ||
    inIpv4Cidr(num, '192.168.0.0', 16) ||
    inIpv4Cidr(num, '198.18.0.0', 15) ||
    inIpv4Cidr(num, '198.51.100.0', 24) ||
    inIpv4Cidr(num, '203.0.113.0', 24) ||
    inIpv4Cidr(num, '224.0.0.0', 4) ||
    inIpv4Cidr(num, '240.0.0.0', 4)
  );
}

export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().split('%')[0] ?? '';
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) {
    return isBlockedIpv4(ip);
  }
  if (ipVersion === 6) {
    if (ip === '::' || ip === '::1') {
      return true;
    }
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice(7);
      if (net.isIP(mapped) === 4) {
        return isBlockedIpv4(mapped);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isBlockedIpv4(ipv4);
        }
      }
      return true;
    }
    const firstHextetStr = ip.split(':')[0] || '0';
    const firstHextet = Number.parseInt(firstHextetStr, 16);
    if (Number.isNaN(firstHextet)) {
      return true;
    }
    if ((firstHextet & 0xfe00) === 0xfc00) {
      return true;
    }
    if ((firstHextet & 0xffc0) === 0xfe80) {
      return true;
    }
    if ((firstHextet & 0xff00) === 0xff00) {
      return true;
    }
    return false;
  }
  return true;
}

async function defaultDnsLookup(hostname: string): Promise<ValidatedAddress[]> {
  const results = await dns.promises.lookup(hostname, { all: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
}

export async function resolveAndValidateHost(
  hostname: string,
  options: SsrfValidationOptions = {}
): Promise<ValidatedAddress[]> {
  const cleanHost = hostname.replace(/^\[|\]$/g, '').trim().toLowerCase();
  if (!cleanHost) {
    throw new Error('Empty hostname');
  }

  if (!options.allowPrivateNetwork && cleanHost === 'localhost') {
    throw new Error('SSRF blocked: localhost is not permitted');
  }

  const literalFamily = net.isIP(cleanHost);
  if (literalFamily !== 0) {
    if (!options.allowPrivateNetwork && isBlockedIp(cleanHost)) {
      throw new Error(`SSRF blocked: private or reserved IP ${cleanHost}`);
    }
    return [{ address: cleanHost, family: literalFamily }];
  }

  const lookup = options.lookupFn ?? defaultDnsLookup;
  const addresses = await lookup(cleanHost);
  if (addresses.length === 0) {
    throw new Error(`DNS resolution returned no addresses for ${cleanHost}`);
  }

  if (!options.allowPrivateNetwork) {
    for (const entry of addresses) {
      if (isBlockedIp(entry.address)) {
        throw new Error(
          `SSRF blocked: hostname ${cleanHost} resolved to restricted IP ${entry.address}`
        );
      }
    }
  }

  return addresses;
}
