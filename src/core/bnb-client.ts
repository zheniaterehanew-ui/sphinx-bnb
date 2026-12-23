import {
  createPublicClient,
  formatEther,
  formatUnits,
  http,
  parseEther,
  type Address,
  type PublicClient,
} from "viem";
import {
  disconnectMixTunnel,
  getTunnelState,
  mixFetch,
  setupMixTunnel,
  type SetupMixTunnelOpts,
} from "@nymproject/mix-fetch";
import {
  BNB_NETWORKS,
  BSC_CONTRACTS,
  ERC20_ABI,
  PANCAKE_ROUTER_V2_ABI,
  type BnbNetworkId,
} from "./networks.js";
import type { StrictMixnetGuard } from "./guard.js";

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let tunnelInitialized = false;

export async function ensureNymTunnel(opts?: SetupMixTunnelOpts): Promise<void> {
  if (tunnelInitialized) return;
  await setupMixTunnel(opts);
  tunnelInitialized = true;
}

export async function closeNymTunnel(): Promise<void> {
  if (!tunnelInitialized) return;
  await disconnectMixTunnel();
  tunnelInitialized = false;
}

export async function readTunnelStatus(): Promise<unknown> {
  try {
    return await getTunnelState();
  } catch {
    return { state: tunnelInitialized ? "ready" : "disconnected" };
  }
}

export function createGuardedMixFetch(guard?: StrictMixnetGuard): FetchLike {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const t0 = Date.now();
    const res = await mixFetch(input, init);
    const ms = Date.now() - t0;
    guard?.recordMixnetCall(url, method, `HTTP ${res.status} via Nym 3-hop Sphinx mixnet (${ms} ms)`);
    return res;
  };
}

export function createBnbClient(params: {
  network: BnbNetworkId;
  fetchFn: FetchLike;
  rpcUrlOverride?: string;
  timeoutMs?: number;
  enableBatch?: boolean;
}): PublicClient {
  const cfg = BNB_NETWORKS[params.network];
  const rpcUrl = params.rpcUrlOverride ?? cfg.rpcUrl;
  return createPublicClient({
    chain: cfg.chain,
    batch: params.enableBatch ? { multicall: false } : undefined,
    transport: http(rpcUrl, {
      fetchFn: params.fetchFn as unknown as typeof globalThis.fetch,
      timeout: params.timeoutMs ?? 60_000,
      retryCount: 1,
      batch: params.enableBatch ? { batchSize: 16, wait: 15 } : false,
    }),
  });
}

export interface ChainSyncSnapshot {
  network: BnbNetworkId;
  chainId: number;
  blockNumber: string;
  gasPriceGwei: string;
  latencyMs: number;
}

export async function fetchChainSyncSnapshot(
  network: BnbNetworkId,
  fetchFn: FetchLike
): Promise<ChainSyncSnapshot> {
  const client = createBnbClient({ network, fetchFn, enableBatch: true });
  const t0 = Date.now();
  const [chainId, blockNumber, gasPrice] = await Promise.all([
    client.getChainId(),
    client.getBlockNumber(),
    client.getGasPrice(),
  ]);
  const latencyMs = Date.now() - t0;
  return {
    network,
    chainId,
    blockNumber: blockNumber.toString(),
    gasPriceGwei: Number(formatUnits(gasPrice, 9)).toFixed(4),
    latencyMs,
  };
}

export interface PortfolioSnapshot {
  address: Address;
  bnbBalance: string;
  usdtBalance: string;
  wbnbBalance: string;
  nonce: number;
  latencyMs: number;
}

export async function fetchBscPortfolio(
  address: Address,
  fetchFn: FetchLike
): Promise<PortfolioSnapshot> {
  const client = createBnbClient({ network: "bsc", fetchFn, enableBatch: true });
  const t0 = Date.now();
  const [bnbRaw, usdtRaw, wbnbRaw, nonce] = await Promise.all([
    client.getBalance({ address }),
    client.readContract({
      address: BSC_CONTRACTS.usdt,
      abi: ERC20_ABI,
      functionName: "balanceOf",
      args: [address],
    }),
    client.readContract({
      address: BSC_CONTRACTS.wbnb,
      abi: ERC20_ABI,
      functionName: "balanceOf",
      args: [address],
    }),
    client.getTransactionCount({ address }),
  ]);
  const latencyMs = Date.now() - t0;
  return {
    address,
    bnbBalance: Number(formatEther(bnbRaw)).toFixed(6),
    usdtBalance: Number(formatUnits(usdtRaw, 18)).toFixed(2),
    wbnbBalance: Number(formatEther(wbnbRaw)).toFixed(6),
    nonce,
    latencyMs,
  };
}

export interface PancakeQuoteSnapshot {
  amountInBnb: string;
  expectedUsdtOut: string;
  impliedBnbPriceUsd: string;
  router: Address;
  latencyMs: number;
}

export async function fetchPancakeBnbToUsdtQuote(
  amountInBnb: string,
  fetchFn: FetchLike
): Promise<PancakeQuoteSnapshot> {
  const client = createBnbClient({ network: "bsc", fetchFn, enableBatch: false });
  const t0 = Date.now();
  const amountInWei = parseEther(amountInBnb);
  const amounts = await client.readContract({
    address: BSC_CONTRACTS.pancakeRouterV2,
    abi: PANCAKE_ROUTER_V2_ABI,
    functionName: "getAmountsOut",
    args: [amountInWei, [BSC_CONTRACTS.wbnb, BSC_CONTRACTS.usdt]],
  });
  const latencyMs = Date.now() - t0;
  const outUsdt = Number(formatUnits(amounts[1] ?? 0n, 18));
  const inNum = Number(amountInBnb);
  const price = inNum > 0 ? outUsdt / inNum : 0;
  return {
    amountInBnb,
    expectedUsdtOut: outUsdt.toFixed(4),
    impliedBnbPriceUsd: price.toFixed(2),
    router: BSC_CONTRACTS.pancakeRouterV2,
    latencyMs,
  };
}

export async function fetchEchoIp(fetchFn: FetchLike): Promise<{ ip: string; latencyMs: number }> {
  const t0 = Date.now();
  const res = await fetchFn("https://api.ipify.org?format=json", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`IP echo endpoint returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as { ip?: string };
  if (!data.ip) {
    throw new Error("IP echo response missing 'ip' field.");
  }
  return { ip: data.ip.trim(), latencyMs: Date.now() - t0 };
}
