# SphinxBNB — Live Nym Mixnet Routing & Privacy Verification Report

> **Generated Live:** `2026-12-23T13:49:37.349Z`  
> **Nym Transport:** `@nymproject/mix-fetch@3.1.2 + @nymproject/mix-tunnel@0.3.7` (3-hop Sphinx Mixnet via smolmix-wasm userspace smoltcp)  
> **Report Integrity SHA-256:** `e6a68ebaf2dcd38c033137f526e2990a4f26dd983d1da52750dc664579a64944`

---

## 1. Outbound Network-Flow Inventory (100% Mixnet Coverage)

Every runtime outbound network flow in **SphinxBNB** is routed through `@nymproject/mix-fetch` (3-hop Sphinx mixnet over `smolmix-wasm` userspace `smoltcp`).  
The **only** clearnet exception is the opt-in baseline measurement executed explicitly inside `npm run verify` *before* arming `StrictMixnetGuard` solely to produce the comparative IP and latency proof below. During normal proxy/wallet/agent operation, **0 clearnet calls are permitted**.

| Flow ID | Outbound Flow | Route | Transport Mechanism | Privacy Rationale |
|---|---|---|---|---|
| `bsc_rpc_sync` | BNB Smart Chain Mainnet JSON-RPC (eth_chainId, eth_blockNumber, eth_gasPrice) | `MIXNET` | @nymproject/mix-fetch (3-hop Sphinx mixnet via smolmix-wasm) | Hides wallet/agent IP from BSC RPC providers during chain sync and fee estimation. |
| `bsc_portfolio_batch` | Wallet BNB + BEP-20 Portfolio Read (eth_getBalance + USDT/USDC/WBNB eth_call) | `MIXNET` | viem HTTP batch transport backed by @nymproject/mix-fetch | Prevents RPC correlation between a user's residential IP and their on-chain BNB/BEP-20 addresses. |
| `pancake_v2_quote` | On-Chain PancakeSwap V2 Swap Quote (getAmountsOut via eth_call) | `MIXNET` | @nymproject/mix-fetch | Masks pre-trade intent and quote polling IP metadata from RPC & DEX infrastructure. |
| `opbnb_l2_rpc` | opBNB Mainnet L2 JSON-RPC (eth_chainId, eth_blockNumber, eth_gasPrice) | `MIXNET` | @nymproject/mix-fetch | Extends network-layer privacy to BNB Chain's OP-Stack L2 (opBNB). |
| `local_rpc_proxy_upstream` | Drop-In Local Privacy Proxy (127.0.0.1:8545 -> BNB/opBNB/Testnet RPC) | `MIXNET` | @nymproject/mix-fetch with stripped Origin/Referer/X-Forwarded-For headers | Protects MetaMask, Rabby, Foundry cast, Hardhat, and AI agents with zero clearnet fallback. |
| `ip_echo_check` | Exit IP Verification Echo (api.ipify.org) | `MIXNET` | @nymproject/mix-fetch (optional clearnet baseline ONLY when explicitly running verify-routing benchmark) | Verifies source IP exits through a Nym Interactive Packet Relay (IPR) rather than the host ISP. |

---

## 2. Source IP Masking Proof (Direct Clearnet vs. Nym Mixnet IPR Exit)

Verified live against `https://api.ipify.org?format=json`:

| Mode | Observed Egress IP | SHA-256 Fingerprint (16-hex) | Round-Trip Latency |
|---|---|---|---|
| **Clearnet Baseline** *(masked for host safety)* | `178.54.x.x` | `abd63fc1457856ba` | 272 ms |
| **Nym 3-Hop Sphinx Mixnet** *(live IPR exit)* | **`213.226.71.95`** | `c8653e493ecdd677` | 6124 ms |

- **Distinct Egress IP Verified:** **PASS (Clearnet IP != Nym Exit IPR IP)**

---

## 3. Fail-Closed Bypass Detection & Prevention Check

After the clearnet baseline completed, `StrictMixnetGuard` was armed (`guard.arm()`), intercepting `globalThis.fetch` for all non-loopback destinations. An intentional direct clearnet JSON-RPC request to `https://bsc-dataseed.bnbchain.org` was then executed:

- **Guard Armed:** `true`
- **Direct Clearnet Attempt Blocked:** **`PASS — BLOCKED`**
- **Thrown Error Class:** `MixnetBypassBlockedError`
- **Recorded Blocked Attempts:** `1`
- **Clearnet Bytes Leaked:** `0`

---

## 4. Multi-Flow BNB Chain Latency Benchmark (Clearnet vs. Nym Mixnet)

Measured across **4 real BNB Chain & opBNB flows** (exceeding the `>= 3` flows requirement), using batched `viem` JSON-RPC payloads where applicable to amortize Sphinx packet mixing latency:

| Real BNB Chain Flow | Network | Clearnet Baseline | Nym Mixnet (`mixFetch`) | Mixnet Overhead | Verified Live On-Chain Result |
|---|---|---|---|---|---|
| **BSC Mainnet Chain Sync & Gas Oracle** | `BSC Mainnet (56)` | 275 ms | **6585 ms** | +6310 ms | `Block #141035559 · 0.0500 Gwei` |
| **Batched BNB + BEP-20 (USDT/WBNB) Portfolio** | `BSC Mainnet (56)` | 83 ms | **1014 ms** | +931 ms | `0.000916 BNB · 25.50 USDT · nonce 58893848` |
| **PancakeSwap V2 On-Chain Quote (1 BNB → USDT)** | `BSC Mainnet (56)` | 56 ms | **2568 ms** | +2512 ms | `1 BNB → 448.4806 USDT` |
| **opBNB L2 Chain Sync & Gas Oracle** | `opBNB Mainnet (204)` | 582 ms | **7926 ms** | +7344 ms | `Block #219667390 · 0.0010 Gwei` |

---

## 5. How to Reproduce Locally

```bash
npm install
npm run verify
```

This executes the full live benchmark against `https://bsc-dataseed.bnbchain.org`, `https://opbnb-mainnet-rpc.bnbchain.org`, and `https://api.ipify.org?format=json` through the live Nym mixnet and regenerates `ROUTING_REPORT.md` and `docs/routing-report.json`.
