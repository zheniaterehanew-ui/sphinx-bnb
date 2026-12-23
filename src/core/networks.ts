import { parseAbi, type Address } from "viem";
import { bsc, bscTestnet, opBNB } from "viem/chains";

export type BnbNetworkId = "bsc" | "bscTestnet" | "opbnb";

export interface BnbNetworkConfig {
  id: BnbNetworkId;
  name: string;
  chainId: number;
  rpcUrl: string;
  explorerUrl: string;
  nativeSymbol: string;
  chain: typeof bsc | typeof bscTestnet | typeof opBNB;
}

export const BNB_NETWORKS: Record<BnbNetworkId, BnbNetworkConfig> = {
  bsc: {
    id: "bsc",
    name: "BNB Smart Chain Mainnet",
    chainId: 56,
    rpcUrl: "https://bsc-dataseed.bnbchain.org",
    explorerUrl: "https://bscscan.com",
    nativeSymbol: "BNB",
    chain: bsc,
  },
  bscTestnet: {
    id: "bscTestnet",
    name: "BNB Smart Chain Testnet",
    chainId: 97,
    rpcUrl: "https://bsc-testnet-rpc.publicnode.com",
    explorerUrl: "https://testnet.bscscan.com",
    nativeSymbol: "tBNB",
    chain: bscTestnet,
  },
  opbnb: {
    id: "opbnb",
    name: "opBNB Mainnet (L2)",
    chainId: 204,
    rpcUrl: "https://opbnb-mainnet-rpc.bnbchain.org",
    explorerUrl: "https://opbnbscan.com",
    nativeSymbol: "BNB",
    chain: opBNB,
  },
};

export const BSC_CONTRACTS = {
  pancakeRouterV2: "0x10ED43C718714eb63d5aA57B78B54704E256024E" as Address,
  wbnb: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c" as Address,
  usdt: "0x55d398326f99059fF775485246999027B3197955" as Address,
  usdc: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d" as Address,
  cake: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82" as Address,
  // Public BSC Binance Hot Wallet 1 (well-known public address for read-only demos)
  demoPublicAddress: "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3" as Address,
} as const;

export const ERC20_ABI = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

export const PANCAKE_ROUTER_V2_ABI = parseAbi([
  "function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)",
]);

export const OUTBOUND_FLOW_INVENTORY = [
  {
    id: "bsc_rpc_sync",
    flow: "BNB Smart Chain Mainnet JSON-RPC (eth_chainId, eth_blockNumber, eth_gasPrice)",
    endpoint: BNB_NETWORKS.bsc.rpcUrl,
    route: "mixnet" as const,
    mechanism: "@nymproject/mix-fetch (3-hop Sphinx mixnet via smolmix-wasm)",
    rationale: "Hides wallet/agent IP from BSC RPC providers during chain sync and fee estimation.",
  },
  {
    id: "bsc_portfolio_batch",
    flow: "Wallet BNB + BEP-20 Portfolio Read (eth_getBalance + USDT/USDC/WBNB eth_call)",
    endpoint: BNB_NETWORKS.bsc.rpcUrl,
    route: "mixnet" as const,
    mechanism: "viem HTTP batch transport backed by @nymproject/mix-fetch",
    rationale: "Prevents RPC correlation between a user's residential IP and their on-chain BNB/BEP-20 addresses.",
  },
  {
    id: "pancake_v2_quote",
    flow: "On-Chain PancakeSwap V2 Swap Quote (getAmountsOut via eth_call)",
    endpoint: BNB_NETWORKS.bsc.rpcUrl,
    route: "mixnet" as const,
    mechanism: "@nymproject/mix-fetch",
    rationale: "Masks pre-trade intent and quote polling IP metadata from RPC & DEX infrastructure.",
  },
  {
    id: "opbnb_l2_rpc",
    flow: "opBNB Mainnet L2 JSON-RPC (eth_chainId, eth_blockNumber, eth_gasPrice)",
    endpoint: BNB_NETWORKS.opbnb.rpcUrl,
    route: "mixnet" as const,
    mechanism: "@nymproject/mix-fetch",
    rationale: "Extends network-layer privacy to BNB Chain's OP-Stack L2 (opBNB).",
  },
  {
    id: "local_rpc_proxy_upstream",
    flow: "Drop-In Local Privacy Proxy (127.0.0.1:8545 -> BNB/opBNB/Testnet RPC)",
    endpoint: "Configured BNB Chain RPC endpoint",
    route: "mixnet" as const,
    mechanism: "@nymproject/mix-fetch with stripped Origin/Referer/X-Forwarded-For headers",
    rationale: "Protects MetaMask, Rabby, Foundry cast, Hardhat, and AI agents with zero clearnet fallback.",
  },
  {
    id: "ip_echo_check",
    flow: "Exit IP Verification Echo (api.ipify.org)",
    endpoint: "https://api.ipify.org?format=json",
    route: "mixnet" as const,
    mechanism: "@nymproject/mix-fetch (optional clearnet baseline ONLY when explicitly running verify-routing benchmark)",
    rationale: "Verifies source IP exits through a Nym Interactive Packet Relay (IPR) rather than the host ISP.",
  },
] as const;
