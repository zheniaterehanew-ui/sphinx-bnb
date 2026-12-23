import { createHash } from "node:crypto";

export class MixnetBypassBlockedError extends Error {
  public readonly blockedUrl: string;
  public readonly timestamp: string;

  constructor(url: string) {
    super(
      `[SphinxBNB StrictMixnetGuard] Clearnet bypass blocked: "${url}". All non-loopback outbound traffic must traverse @nymproject/mix-fetch.`
    );
    this.name = "MixnetBypassBlockedError";
    this.blockedUrl = url;
    this.timestamp = new Date().toISOString();
  }
}

export interface GuardAuditEvent {
  timestamp: string;
  action: "BLOCKED_CLEARNET_BYPASS" | "ALLOWED_LOOPBACK" | "MIXNET_REQUEST";
  url: string;
  method: string;
  detail: string;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Strips client-identifying headers before forwarding any JSON-RPC call over Nym Mixnet.
 */
export function sanitizeOutboundHeaders(
  headers: Record<string, string | string[] | undefined>
): Record<string, string> {
  const blocked = new Set([
    "host",
    "connection",
    "content-length",
    "accept-encoding",
    "x-forwarded-for",
    "x-real-ip",
    "cf-connecting-ip",
    "true-client-ip",
    "origin",
    "referer",
    "cookie",
    "user-agent",
    "sec-ch-ua",
    "sec-ch-ua-platform",
    "sec-ch-ua-mobile",
  ]);
  const clean: Record<string, string> = {
    "Content-Type": "application/json",
  };
  for (const [key, val] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (blocked.has(lower) || val === undefined) continue;
    clean[key] = Array.isArray(val) ? val.join(", ") : val;
  }
  return clean;
}

/**
 * Redacts a clearnet IPv4/IPv6 address for safe publication in public routing reports
 * while retaining a deterministic SHA-256 fingerprint proving divergence from the Nym IPR exit IP.
 */
export function redactClearnetIp(ip: string): { masked: string; sha256Prefix: string } {
  const trimmed = ip.trim();
  const sha256Prefix = createHash("sha256").update(trimmed).digest("hex").slice(0, 16);
  if (trimmed.includes(".")) {
    const parts = trimmed.split(".");
    if (parts.length === 4) {
      return { masked: `${parts[0]}.${parts[1]}.x.x`, sha256Prefix };
    }
  }
  if (trimmed.includes(":")) {
    const parts = trimmed.split(":");
    return { masked: `${parts.slice(0, 2).join(":")}:xxxx::xxxx`, sha256Prefix };
  }
  return { masked: "redacted", sha256Prefix };
}

/**
 * Fail-closed global fetch guard.
 * When armed, intercepts globalThis.fetch and refuses any non-loopback clearnet call,
 * guaranteeing that accidental direct fetch() calls from SDKs or AI agents cannot leak host IP.
 */
export class StrictMixnetGuard {
  private originalFetch: typeof globalThis.fetch | null = null;
  private armed = false;
  private events: GuardAuditEvent[] = [];
  private allowedInternalHosts: Set<string>;

  constructor(extraAllowedHosts: string[] = []) {
    this.allowedInternalHosts = new Set(extraAllowedHosts.map((h) => h.toLowerCase()));
  }

  public isArmed(): boolean {
    return this.armed;
  }

  public arm(): void {
    if (this.armed) return;
    this.originalFetch = globalThis.fetch.bind(globalThis);
    const savedOriginal = this.originalFetch;
    const guardRef = this;

    globalThis.fetch = (async function guardedFetch(
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

      if (isLoopbackUrl(url)) {
        guardRef.record({
          timestamp: new Date().toISOString(),
          action: "ALLOWED_LOOPBACK",
          url,
          method,
          detail: "Localhost loopback call permitted.",
        });
        return savedOriginal(input, init);
      }

      try {
        const host = new URL(url).hostname.toLowerCase();
        if (guardRef.allowedInternalHosts.has(host)) {
          return savedOriginal(input, init);
        }
      } catch {
        // Fall through to fail-closed block
      }

      guardRef.record({
        timestamp: new Date().toISOString(),
        action: "BLOCKED_CLEARNET_BYPASS",
        url,
        method,
        detail: "Direct clearnet fetch blocked by StrictMixnetGuard (0 bytes leaked).",
      });
      throw new MixnetBypassBlockedError(url);
    }) as typeof globalThis.fetch;

    this.armed = true;
  }

  public disarm(): void {
    if (!this.armed || !this.originalFetch) return;
    globalThis.fetch = this.originalFetch;
    this.originalFetch = null;
    this.armed = false;
  }

  public recordMixnetCall(url: string, method: string, detail: string): void {
    this.record({
      timestamp: new Date().toISOString(),
      action: "MIXNET_REQUEST",
      url,
      method: method.toUpperCase(),
      detail,
    });
  }

  private record(ev: GuardAuditEvent): void {
    this.events.push(ev);
    if (this.events.length > 200) {
      this.events.shift();
    }
  }

  public getAuditLog(): GuardAuditEvent[] {
    return [...this.events];
  }

  public getStats(): {
    armed: boolean;
    totalMixnetRequests: number;
    blockedClearnetAttempts: number;
    allowedLoopbackCalls: number;
  } {
    let totalMixnetRequests = 0;
    let blockedClearnetAttempts = 0;
    let allowedLoopbackCalls = 0;
    for (const e of this.events) {
      if (e.action === "MIXNET_REQUEST") totalMixnetRequests++;
      else if (e.action === "BLOCKED_CLEARNET_BYPASS") blockedClearnetAttempts++;
      else if (e.action === "ALLOWED_LOOPBACK") allowedLoopbackCalls++;
    }
    return {
      armed: this.armed,
      totalMixnetRequests,
      blockedClearnetAttempts,
      allowedLoopbackCalls,
    };
  }
}
