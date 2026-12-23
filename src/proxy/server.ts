import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { BNB_NETWORKS, OUTBOUND_FLOW_INVENTORY, type BnbNetworkId } from "../core/networks.js";
import {
  MixnetBypassBlockedError,
  StrictMixnetGuard,
  sanitizeOutboundHeaders,
} from "../core/guard.js";
import {
  closeNymTunnel,
  createGuardedMixFetch,
  ensureNymTunnel,
  readTunnelStatus,
  type FetchLike,
} from "../core/bnb-client.js";

export interface ProxyServerOptions {
  network: BnbNetworkId;
  upstreamRpcUrl?: string;
  transportFetch?: FetchLike;
  guard?: StrictMixnetGuard;
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(JSON.stringify(payload, null, 2));
}

export function createSphinxProxyServer(options: ProxyServerOptions) {
  const netCfg = BNB_NETWORKS[options.network];
  const upstreamUrl = options.upstreamRpcUrl ?? netCfg.rpcUrl;
  const guard = options.guard ?? new StrictMixnetGuard();
  const mixFetchFn = options.transportFetch ?? createGuardedMixFetch(guard);

  let forwardedCount = 0;
  let totalLatencyMs = 0;
  let lastError: string | null = null;
  const recentMethods: Array<{ timestamp: string; method: string; latencyMs: number; status: number }> = [];

  const server = createServer(async (req, res) => {
    const url = req.url ?? "/";
    const method = (req.method ?? "GET").toUpperCase();

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    if (method === "GET" && url === "/health") {
      const tunnel = await readTunnelStatus();
      sendJson(res, 200, {
        service: "sphinx-bnb-proxy",
        status: "ok",
        failClosed: guard.isArmed(),
        network: netCfg.id,
        chainId: netCfg.chainId,
        upstreamRpc: upstreamUrl,
        tunnel,
        stats: {
          forwardedRpcCalls: forwardedCount,
          avgLatencyMs: forwardedCount > 0 ? Math.round(totalLatencyMs / forwardedCount) : 0,
          ...guard.getStats(),
          lastError,
        },
      });
      return;
    }

    if (method === "GET" && url === "/audit-log") {
      sendJson(res, 200, {
        failClosed: guard.isArmed(),
        flowInventory: OUTBOUND_FLOW_INVENTORY,
        stats: guard.getStats(),
        recentRpcMethods: recentMethods.slice(-30),
        guardEvents: guard.getAuditLog().slice(-50),
      });
      return;
    }

    if (method === "POST" && url === "/test-bypass-guard") {
      try {
        await globalThis.fetch(upstreamUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", method: "eth_chainId", params: [], id: 999 }),
        });
        sendJson(res, 500, {
          bypassBlocked: false,
          warning: "Direct clearnet fetch was NOT blocked — StrictMixnetGuard is disarmed.",
        });
      } catch (err: unknown) {
        const isExpected = err instanceof MixnetBypassBlockedError;
        sendJson(res, 200, {
          bypassBlocked: isExpected,
          errorName: err instanceof Error ? err.name : "UnknownError",
          message: err instanceof Error ? err.message : String(err),
          guardStats: guard.getStats(),
        });
      }
      return;
    }

    // Standard Ethereum / BNB Chain JSON-RPC endpoint (POST /)
    if (method === "POST" && (url === "/" || url === "/rpc")) {
      const rawBody = await readRawBody(req);
      let rpcMethodLabel = "unknown";
      try {
        const parsed = JSON.parse(rawBody) as { method?: string } | Array<{ method?: string }>;
        if (Array.isArray(parsed)) {
          rpcMethodLabel = `batch[${parsed.length}]:${parsed.map((p) => p.method ?? "?").join(",")}`;
        } else if (parsed && typeof parsed.method === "string") {
          rpcMethodLabel = parsed.method;
        }
      } catch {
        sendJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: invalid JSON-RPC body" },
        });
        return;
      }

      const cleanHeaders = sanitizeOutboundHeaders(req.headers);
      const t0 = Date.now();
      try {
        // Strictly routed through Nym mixFetch — NEVER falls back to clearnet
        const upstreamRes = await mixFetchFn(upstreamUrl, {
          method: "POST",
          headers: cleanHeaders,
          body: rawBody,
        });
        const responseText = await upstreamRes.text();
        const latencyMs = Date.now() - t0;
        forwardedCount++;
        totalLatencyMs += latencyMs;
        recentMethods.push({
          timestamp: new Date().toISOString(),
          method: rpcMethodLabel,
          latencyMs,
          status: upstreamRes.status,
        });
        if (recentMethods.length > 100) recentMethods.shift();

        res.writeHead(upstreamRes.status, {
          "Content-Type": "application/json; charset=utf-8",
          "X-SphinxBNB-Route": "nym-3hop-sphinx-mixnet",
          "X-SphinxBNB-Latency-Ms": String(latencyMs),
          "Access-Control-Allow-Origin": "*",
        });
        res.end(responseText);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = msg;
        sendJson(res, 502, {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32099,
            message: `SphinxBNB fail-closed error (clearnet fallback disabled): ${msg}`,
          },
        });
      }
      return;
    }

    sendJson(res, 404, { error: "Not found. POST JSON-RPC to / or GET /health, /audit-log." });
  });

  return { server, guard };
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith("server.ts") || process.argv[1].endsWith("server.js"));

if (isDirectRun) {
  const port = Number(process.env.PORT ?? 8545);
  const netArg = (process.env.BNB_NETWORK ?? "bsc") as BnbNetworkId;
  const network: BnbNetworkId = netArg in BNB_NETWORKS ? netArg : "bsc";

  (async () => {
    console.log(`[SphinxBNB] Bootstrapping Nym 3-hop Sphinx Mixnet tunnel (smolmix-wasm)...`);
    await ensureNymTunnel();
    const guard = new StrictMixnetGuard();
    guard.arm();
    const { server } = createSphinxProxyServer({ network, guard });
    server.listen(port, "127.0.0.1", () => {
      console.log(`[SphinxBNB] Fail-Closed BNB Privacy RPC Proxy listening at http://127.0.0.1:${port}`);
      console.log(`[SphinxBNB] Target Network: ${BNB_NETWORKS[network].name} (Chain ID ${BNB_NETWORKS[network].chainId})`);
      console.log(`[SphinxBNB] StrictMixnetGuard: ARMED (0 clearnet fallback).`);
    });
    const shutdown = async () => {
      server.close();
      await closeNymTunnel();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  })().catch((err) => {
    console.error("[SphinxBNB] Fatal startup error:", err);
    process.exit(1);
  });
}
