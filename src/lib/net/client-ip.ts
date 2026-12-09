import { isIP } from "node:net";

/**
 * Derive and canonicalize the trusted client IP from X-Forwarded-For, trusting
 * exactly `TRUSTED_PROXY_COUNT` hops from the right of the chain.
 *
 * Kept Next-free and DB-free so Auth.js, Server Actions, Route Handlers, and
 * unit tests can share one implementation without framework coupling.
 */
export const MAX_IP_LENGTH = 45;

export type IpAnomaly = "unexpected-xff" | "proxy-chain-short" | "invalid-xff-ip";

export interface TrustedIpResolution {
  ip: string;
  anomaly?: IpAnomaly;
}

const DISALLOWED_IP_CHARS = /[\s\p{Cc}\p{Zl}\p{Zp}%]/u;
const BRACKETED_IPV6 = /^\[([^\]]+)\](?::(\d{1,5}))?$/;
const IPV4_WITH_PORT = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/;
const IPV4_MAPPED_DOTTED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const IPV4_MAPPED_HEX = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

function isValidPort(rawPort: string): boolean {
  if (!/^\d{1,5}$/.test(rawPort)) return false;
  const port = Number(rawPort);
  return port >= 1 && port <= 65535;
}

/**
 * Validate and canonicalize an IPv4 or IPv6 address token:
 * - rejects empty, whitespace, control characters, `%zone` IDs, and oversized values
 * - strips `:port` on IPv4 or `[ipv6]:port` when port is valid 1..65535
 * - canonicalizes IPv4-mapped IPv6 (`::ffff:a.b.c.d` / `::ffff:xxxx:yyyy`) to IPv4
 * - enforces final length <= 45 chars (`NVARCHAR(45)`)
 */
export function normalizeIp(raw: string): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > 64 || DISALLOWED_IP_CHARS.test(raw)) {
    return null;
  }

  let candidate = raw;
  const bracketMatch = BRACKETED_IPV6.exec(raw);
  if (bracketMatch) {
    const [, inner, port] = bracketMatch;
    if (!inner || (port !== undefined && !isValidPort(port))) return null;
    if (isIP(inner) !== 6) return null;
    candidate = inner;
  } else {
    const v4PortMatch = IPV4_WITH_PORT.exec(raw);
    if (v4PortMatch) {
      const [, host, port] = v4PortMatch;
      if (!host || !port || !isValidPort(port) || isIP(host) !== 4) return null;
      candidate = host;
    }
  }

  const version = isIP(candidate);
  if (version === 0) return null;

  let normalized = candidate.toLowerCase();
  if (version === 6) {
    try {
      const parsed = new URL(`http://[${normalized}]/`);
      if (parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")) {
        normalized = parsed.hostname.slice(1, -1).toLowerCase();
      }
    } catch {
      return null;
    }
    const dottedMapped = IPV4_MAPPED_DOTTED.exec(normalized);
    if (dottedMapped?.[1] && isIP(dottedMapped[1]) === 4) {
      normalized = dottedMapped[1];
    } else {
      const hexMapped = IPV4_MAPPED_HEX.exec(normalized);
      if (hexMapped?.[1] && hexMapped?.[2]) {
        const hi = Number.parseInt(hexMapped[1], 16);
        const lo = Number.parseInt(hexMapped[2], 16);
        const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        if (isIP(v4) === 4) normalized = v4;
      }
    }
  }

  if (normalized.length > MAX_IP_LENGTH || isIP(normalized) === 0) return null;
  return normalized;
}

/**
 * Extract the client IP appended by the outermost of `trustedProxyCount`
 * trusted proxies (`addrs[addrs.length - trustedProxyCount]`), failing closed
 * to `"unknown"` on missing, short, empty-segment, or malformed proxy chains.
 */
export function resolveTrustedIp(
  headers: Headers | undefined,
  trustedProxyCount: number,
): TrustedIpResolution {
  const rawXff = headers?.get("x-forwarded-for");

  if (!Number.isInteger(trustedProxyCount) || trustedProxyCount <= 0) {
    if (rawXff && rawXff.trim().length > 0) {
      return { ip: "unknown", anomaly: "unexpected-xff" };
    }
    return { ip: "unknown" };
  }

  if (!rawXff || rawXff.trim().length === 0) {
    return { ip: "unknown", anomaly: "proxy-chain-short" };
  }

  // Keep empty segments so malformed trailing/adjacent commas fail closed.
  const addrs = rawXff.split(",").map((segment) => segment.trim());
  if (addrs.length < trustedProxyCount) {
    return { ip: "unknown", anomaly: "proxy-chain-short" };
  }

  const trustedSlice = addrs.slice(addrs.length - trustedProxyCount);
  let clientIp: string | null = null;
  for (let i = 0; i < trustedSlice.length; i += 1) {
    const normalized = normalizeIp(trustedSlice[i]!);
    if (!normalized) {
      return { ip: "unknown", anomaly: "invalid-xff-ip" };
    }
    if (i === 0) clientIp = normalized;
  }

  return clientIp ? { ip: clientIp } : { ip: "unknown", anomaly: "invalid-xff-ip" };
}

/** Convenience wrapper returning the canonical IP string or `"unknown"`. */
export function getTrustedIp(headers: Headers | undefined, trustedProxyCount: number): string {
  return resolveTrustedIp(headers, trustedProxyCount).ip;
}
