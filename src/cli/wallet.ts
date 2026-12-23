import { isAddress, type Address } from "viem";
import {
  closeNymTunnel,
  createGuardedMixFetch,
  ensureNymTunnel,
  fetchBscPortfolio,
  fetchChainSyncSnapshot,
  fetchEchoIp,
  fetchPancakeBnbToUsdtQuote,
} from "../core/bnb-client.js";
import { StrictMixnetGuard } from "../core/guard.js";
import { BSC_CONTRACTS } from "../core/networks.js";

async function main() {
  const argAddr = process.argv[2] ?? BSC_CONTRACTS.demoPublicAddress;
  if (!isAddress(argAddr)) {
    console.error(`Invalid BNB Chain / EVM address: "${argAddr}"`);
    process.exit(1);
  }
  const address = argAddr as Address;
  const amountInBnb = process.argv[3] ?? "1";

  console.log("[SphinxBNB] Bootstrapping Nym 3-hop Sphinx Mixnet tunnel...");
  await ensureNymTunnel();

  const guard = new StrictMixnetGuard();
  guard.arm();
  const mixFetchFn = createGuardedMixFetch(guard);

  const [ip, sync, portfolio, quote] = await Promise.all([
    fetchEchoIp(mixFetchFn),
    fetchChainSyncSnapshot("bsc", mixFetchFn),
    fetchBscPortfolio(address, mixFetchFn),
    fetchPancakeBnbToUsdtQuote(amountInBnb, mixFetchFn),
  ]);

  console.log(
    JSON.stringify(
      {
        mode: "strict-nym-mixnet",
        failClosedGuardArmed: guard.isArmed(),
        nymExitIp: ip.ip,
        bscMainnet: sync,
        portfolio,
        pancakeV2Quote: quote,
        guardStats: guard.getStats(),
      },
      null,
      2
    )
  );

  await closeNymTunnel();
  guard.disarm();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("[SphinxBNB Wallet CLI Error]", err);
  await closeNymTunnel().catch(() => {});
  process.exit(1);
});
