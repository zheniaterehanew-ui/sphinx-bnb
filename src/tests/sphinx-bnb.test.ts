import { afterEach, describe, expect, it } from "vitest";
import {
  MixnetBypassBlockedError,
  StrictMixnetGuard,
  isLoopbackUrl,
  redactClearnetIp,
  sanitizeOutboundHeaders,
} from "../core/guard.js";
import { BNB_NETWORKS, OUTBOUND_FLOW_INVENTORY } from "../core/networks.js";
import { createSphinxProxyServer } from "../proxy/server.js";

describe("StrictMixnetGuard (Fail-Closed Clearnet Leak Prevention)", () => {
  const activeGuards: StrictMixnetGuard[] = [];

  afterEach(() => {
    for (const g of activeGuards.splice(0)) {
      g.disarm();
    }
  });

  it("blocks direct clearnet fetch to BNB RPC when armed and logs zero-leak audit event", async () => {
    const guard = new StrictMixnetGuard();
    activeGuards.push(guard);
    guard.arm();
    expect(guard.isArmed()).toBe(true);

    await expect(
      globalThis.fetch("https://bsc-dataseed.bnbchain.org", { method: "POST" })
    ).rejects.toBeInstanceOf(MixnetBypassBlockedError);

    const stats = guard.getStats();
    expect(stats.blockedClearnetAttempts).toBe(1);
    expect(guard.getAuditLog()[0]?.action).toBe("BLOCKED_CLEARNET_BYPASS");
  });

  it("recognizes IPv4 and IPv6 loopback URLs while rejecting external hosts", () => {
    expect(isLoopbackUrl("http://127.0.0.1:8545/health")).toBe(true);
    expect(isLoopbackUrl("http://localhost:3000/")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:8545/rpc")).toBe(true);
    expect(isLoopbackUrl("https://bsc-dataseed.bnbchain.org")).toBe(false);
    expect(isLoopbackUrl("https://api.ipify.org?format=json")).toBe(false);
  });

  it("strips client-identifying HTTP headers before forwarding over Nym mixnet", () => {
    const clean = sanitizeOutboundHeaders({
      host: "127.0.0.1:8545",
      origin: "https://metamask.local",
      referer: "https://app.pancakeswap.finance/",
      "x-forwarded-for": "203.0.113.42",
      "user-agent": "Mozilla/5.0",
      cookie: "session=secret",
      "x-custom-trace": "keep-if-safe",
    });

    expect(clean["Content-Type"]).toBe("application/json");
    expect(clean["origin"]).toBeUndefined();
    expect(clean["referer"]).toBeUndefined();
    expect(clean["x-forwarded-for"]).toBeUndefined();
    expect(clean["user-agent"]).toBeUndefined();
    expect(clean["cookie"]).toBeUndefined();
    expect(clean["x-custom-trace"]).toBe("keep-if-safe");
  });

  it("redacts IPv4 and IPv6 clearnet addresses with deterministic SHA-256 fingerprints", () => {
    const v4 = redactClearnetIp("198.51.100.77");
    expect(v4.masked).toBe("198.51.x.x");
    expect(v4.sha256Prefix).toHaveLength(16);

    const v6 = redactClearnetIp("2001:0db8:85a3:0000:0000:8a2e:0370:7334");
    expect(v6.masked).toBe("2001:0db8:xxxx::xxxx");
    expect(v6.sha256Prefix).toHaveLength(16);
  });
});

describe("BNB Network Catalog & Flow Inventory", () => {
  it("configures BSC Mainnet (56), BSC Testnet (97), and opBNB (204) with 100% mixnet inventory", () => {
    expect(BNB_NETWORKS.bsc.chainId).toBe(56);
    expect(BNB_NETWORKS.bscTestnet.chainId).toBe(97);
    expect(BNB_NETWORKS.opbnb.chainId).toBe(204);
    expect(OUTBOUND_FLOW_INVENTORY.length).toBeGreaterThanOrEqual(5);
    for (const item of OUTBOUND_FLOW_INVENTORY) {
      expect(item.route).toBe("mixnet");
    }
  });
});

describe("SphinxBNB Local Fail-Closed JSON-RPC Proxy Integration", () => {
  it("forwards JSON-RPC calls strictly through injected mixFetch transport and exposes /health + /audit-log", async () => {
    const guard = new StrictMixnetGuard();
    guard.arm();

    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    const fakeMixFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      guard.recordMixnetCall(capturedUrl, "POST", "HTTP 200 via test mixnet");
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x38" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const { server } = createSphinxProxyServer({
      network: "bsc",
      guard,
      transportFetch: fakeMixFetch,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind test port");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. JSON-RPC call routed via mixnet transport with stripped Origin/Referer
      const rpcRes = await globalThis.fetch(baseUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil-tracker.example",
          "X-Forwarded-For": "198.51.100.99",
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "eth_chainId", params: [], id: 1 }),
      });
      expect(rpcRes.status).toBe(200);
      expect(rpcRes.headers.get("x-sphinx-bnb-route") ?? rpcRes.headers.get("x-sphinxbnb-route")).toBe(
        "nym-3hop-sphinx-mixnet"
      );
      const rpcBody = (await rpcRes.json()) as { result: string };
      expect(rpcBody.result).toBe("0x38");
      expect(capturedUrl).toBe(BNB_NETWORKS.bsc.rpcUrl);
      expect(capturedHeaders["Origin"]).toBeUndefined();
      expect(capturedHeaders["origin"]).toBeUndefined();
      expect(capturedHeaders["X-Forwarded-For"]).toBeUndefined();

      // 2. Live bypass-guard self-test endpoint proves direct clearnet fetch is blocked
      const guardRes = await globalThis.fetch(`${baseUrl}/test-bypass-guard`, { method: "POST" });
      const guardJson = (await guardRes.json()) as { bypassBlocked: boolean; errorName: string };
      expect(guardRes.status).toBe(200);
      expect(guardJson.bypassBlocked).toBe(true);
      expect(guardJson.errorName).toBe("MixnetBypassBlockedError");

      // 3. Health & Audit Log endpoints reflect real stats
      const healthRes = await globalThis.fetch(`${baseUrl}/health`);
      const healthJson = (await healthRes.json()) as {
        failClosed: boolean;
        chainId: number;
        stats: { forwardedRpcCalls: number; blockedClearnetAttempts: number };
      };
      expect(healthJson.failClosed).toBe(true);
      expect(healthJson.chainId).toBe(56);
      expect(healthJson.stats.forwardedRpcCalls).toBe(1);
      expect(healthJson.stats.blockedClearnetAttempts).toBe(1);
    } finally {
      server.close();
      guard.disarm();
    }
  });

  it("fails closed with JSON-RPC -32099 error when mixnet transport errors (never falls back to clearnet)", async () => {
    const guard = new StrictMixnetGuard();
    guard.arm();

    const failingMixFetch = async () => {
      throw new Error("Simulated Nym IPR gateway unreachable");
    };

    const { server } = createSphinxProxyServer({
      network: "opbnb",
      guard,
      transportFetch: failingMixFetch,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind test port");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const res = await globalThis.fetch(baseUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "eth_blockNumber", params: [], id: 7 }),
      });
      expect(res.status).toBe(502);
      const body = (await res.json()) as { error: { code: number; message: string } };
      expect(body.error.code).toBe(-32099);
      expect(body.error.message).toContain("fail-closed");
    } finally {
      server.close();
      guard.disarm();
    }
  });

  it("rejects malformed JSON-RPC bodies with standard -32700 parse error", async () => {
    const { server } = createSphinxProxyServer({
      network: "bscTestnet",
      transportFetch: async () => new Response("{}"),
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind test port");
    try {
      const res = await globalThis.fetch(`http://127.0.0.1:${addr.port}`, {
        method: "POST",
        body: "{not-valid-json",
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: number } };
      expect(body.error.code).toBe(-32700);
    } finally {
      server.close();
    }
  });
});
