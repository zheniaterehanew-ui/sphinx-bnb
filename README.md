# SphinxBNB

[![CI](https://github.com/zheniaterehanew-ui/sphinx-bnb/actions/workflows/ci.yml/badge.svg)](https://github.com/zheniaterehanew-ui/sphinx-bnb/actions/workflows/ci.yml)

**Fail-Closed Nym 3-Hop Sphinx Mixnet Privacy Shield, Drop-In JSON-RPC Proxy & Live Routing Verifier for BNB Smart Chain (Mainnet/Testnet) and opBNB.**

Built for **BNB Privacy Hackathon — Nym Track: Network Privacy for Wallets, Apps, and Agents**.

- **Live Telemetry & Setup Dashboard (GitHub Pages):** [https://zheniaterehanew-ui.github.io/sphinx-bnb/](https://zheniaterehanew-ui.github.io/sphinx-bnb/)
- **HD Demo Video (Direct Browser Player, Zero Login):** [https://zheniaterehanew-ui.github.io/sphinx-bnb/demo.html](https://zheniaterehanew-ui.github.io/sphinx-bnb/demo.html)
- **Full Verified Routing Report (Live Nym IPR Proof + 4 BNB Chain Flows):** [ROUTING_REPORT.md](./ROUTING_REPORT.md)

---

## Dashboard Preview (Verified Live Telemetry)

### 1. Live Nym Exit IPR Proof & Fail-Closed `StrictMixnetGuard`
![SphinxBNB IP Masking and Fail-Closed Guard](demo/sphinxbnb_ip_guard.png)

### 2. Clearnet vs. Nym 3-Hop Mixnet Latency Benchmark (4 Real BNB & opBNB Flows)
![SphinxBNB Latency Benchmark](demo/sphinxbnb_latency.png)

### 3. Complete 6/6 Mixnet Outbound Flow Inventory
![SphinxBNB Outbound Flow Inventory](demo/sphinxbnb_inventory.png)

### 4. Drop-In Local Proxy Setup (MetaMask, Foundry, viem & AI Agents)
![SphinxBNB Drop-In Proxy Setup](demo/sphinxbnb_setup.png)

---

## Why SphinxBNB Exists

Even when BNB Chain users avoid reusing addresses or use privacy protocols on-chain, **every standard wallet (`MetaMask`, `Rabby`), CLI (`Foundry cast`), and AI agent leaks the user's residential IP address and request timing** to BSC/opBNB JSON-RPC nodes and DEX infrastructure on every `eth_getBalance`, `eth_call`, and quote poll.

**SphinxBNB** eliminates network-layer metadata leakage across the entire BNB Chain stack without modifying existing wallets or contracts:

1. **100% Mixnet Outbound Routing (`@nymproject/mix-fetch@3.1.2` + `@nymproject/mix-tunnel@0.3.7`):** Routes BNB Smart Chain Mainnet (`56`), BSC Testnet (`97`), opBNB Mainnet (`204`), BEP-20 portfolio reads, and PancakeSwap V2 on-chain quotes (`getAmountsOut`) through Nym's **3-hop Sphinx Mixnet** (`smolmix-wasm` userspace `smoltcp`).
2. **Fail-Closed Clearnet Leak Prevention (`StrictMixnetGuard`):** Intercepts `globalThis.fetch` and immediately throws `MixnetBypassBlockedError` (**0 bytes leaked**) if any SDK, dependency, or agent attempts a direct non-loopback clearnet call.
3. **Drop-In Local BNB Privacy RPC Proxy (`http://127.0.0.1:8545`):** Strips identifying HTTP headers (`Origin`, `Referer`, `X-Forwarded-For`, `User-Agent`, `Cookie`) and forwards all JSON-RPC calls strictly over Nym Mixnet—returning JSON-RPC `-32099` fail-closed errors instead of silently falling back to clearnet if the mixnet is unreachable.
4. **JSON-RPC Batching Optimization:** Uses `viem` HTTP batch transport (`batchSize: 16`) over a persistent warm `smolmix` tunnel, cutting multi-call BNB + BEP-20 portfolio mixnet latency from **6,585 ms (cold)** down to **1,014 ms (warm, 6.5× faster)**.

---

## Live Verified Routing Proof (Zero Mocks)

Executed live on **December 23, 2026** via `npm run verify` (full reproducible report in [`ROUTING_REPORT.md`](./ROUTING_REPORT.md)):

- **Nym Mixnet Connection:** Auto-discovered **634 live IPR candidates**, connected to Nym IPR in **1.04 s**
- **Source IP Divergence (`api.ipify.org`):** Clearnet baseline `178.54.x.x` (`sha256: abd63fc1457856ba`) vs. **Nym Exit IPR `213.226.71.95`** (`sha256: c8653e493ecdd677`) → **PASS**
- **Fail-Closed Bypass Guard:** Direct `fetch("https://bsc-dataseed.bnbchain.org")` threw `MixnetBypassBlockedError` → **PASS (0 bytes leaked)**
- **4 Live BNB Chain & opBNB Mainnet Flows Benchmarked:**

| Real BNB Chain Flow | Network | Clearnet | Nym Mixnet (`mixFetch`) | Verified On-Chain Output |
|---|---|---|---|---|
| **BSC Mainnet Chain Sync & Gas Oracle** | BSC Mainnet (56) | 275 ms | **6,585 ms** *(cold)* | `Block #141035559 · 0.0500 Gwei` |
| **Batched BNB + BEP-20 (USDT/WBNB) Portfolio** | BSC Mainnet (56) | 83 ms | **1,014 ms** *(warm batched)* | `0.000916 BNB · 25.50 USDT · nonce 58893848` |
| **PancakeSwap V2 Quote (`1 BNB → USDT`)** | BSC Mainnet (56) | 56 ms | **2,568 ms** | `1 BNB → 448.4806 USDT` |
| **opBNB L2 Chain Sync & Gas Oracle** | opBNB Mainnet (204) | 582 ms | **7,926 ms** | `Block #219667390 · 0.0010 Gwei` |

---

## Quick Start

### Prerequisites
- **Node.js >= 22** (required for `@nymproject/mix-tunnel` Node `smolmix-wasm` build). Zero API keys or private keys required.

### 1. Install & Run Automated Tests (8 Tests)
```bash
npm install
npm run typecheck
npm run build
npm test
```

### 2. Run the Full Live Nym Mixnet Verification & Regenerate `ROUTING_REPORT.md`
```bash
npm run verify
```

### 3. Start the Drop-In Fail-Closed BNB Chain Mixnet RPC Proxy
```bash
# Default: BNB Smart Chain Mainnet (56) on http://127.0.0.1:8545
npm run proxy

# Or target opBNB Mainnet (204) or BSC Testnet (97):
BNB_NETWORK=opbnb PORT=8545 npm run proxy
BNB_NETWORK=bscTestnet PORT=8545 npm run proxy
```

### 4. Inspect Any BNB Chain Wallet & PancakeSwap V2 Quote Privately via CLI
```bash
npm run wallet -- 0x8894E0a0c962CB723c1976a4421c95949bE2D4E3 1
```

---

## Architecture

```text
src/
├── core/
│   ├── networks.ts      # BSC Mainnet (56), BSC Testnet (97), opBNB (204), PancakeSwap V2 & flow inventory
│   ├── guard.ts         # StrictMixnetGuard (fail-closed globalThis.fetch blocker), header scrubber, IP redactor
│   └── bnb-client.ts    # viem + @nymproject/mix-fetch batched transport for BSC, opBNB & PancakeSwap V2
├── proxy/
│   └── server.ts        # Fail-closed local JSON-RPC proxy (127.0.0.1:8545) + /health, /audit-log, /test-bypass-guard
├── cli/
│   ├── verify-routing.ts # Live Clearnet vs. Nym Mixnet benchmark + ROUTING_REPORT.md generator
│   └── wallet.ts        # Metadata-private BNB portfolio & PancakeSwap V2 quote CLI
└── tests/
    └── sphinx-bnb.test.ts # 8 unit + local proxy fail-closed integration tests
docs/
├── index.html           # Interactive Live Telemetry & Wallet Setup Dashboard (GitHub Pages)
└── routing-report.json  # Machine-readable verified Nym Mixnet benchmark telemetry
```

## License

MIT — see [LICENSE](./LICENSE).
