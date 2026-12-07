#!/usr/bin/env node
import { fetchCoinGeckoToken, fetchSolanaMintInfo, evaluateGuardrail } from "./core.mjs";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  const mint = args._[1];

  if (!cmd || cmd !== "audit" || !mint) {
    console.error("Usage: geckoguard audit <solana_mint> [--price <usd>] [--amount <usd>] [--max-dev <pct>] [--json]");
    process.exit(1);
  }

  const proposedPriceUsd = args.price !== undefined ? Number(args.price) : null;
  const tradeAmountUsd = args.amount !== undefined ? Number(args.amount) : null;
  const maxDeviationPct = args["max-dev"] !== undefined ? Number(args["max-dev"]) : 2.0;

  const [cgData, solanaInfo] = await Promise.all([
    fetchCoinGeckoToken(mint),
    fetchSolanaMintInfo(mint),
  ]);

  const result = evaluateGuardrail({
    cgData,
    solanaInfo,
    proposedPriceUsd,
    tradeAmountUsd,
    maxDeviationPct,
  });

  if (args.json) {
    console.log(JSON.stringify({ token: cgData, solana: solanaInfo, guardrail: result }, null, 2));
    return;
  }

  console.log(`=== GeckoGuard Audit: ${cgData.name || mint} (${cgData.symbol || "UNKNOWN"}) ===`);
  console.log(`Verdict: ${result.verdict} | Safety Score: ${result.score}/100`);
  console.log(`Spot Price (CoinGecko): ${result.metrics.spotPriceUsd !== null ? `$${result.metrics.spotPriceUsd}` : "N/A"}`);
  if (result.metrics.deviationPct !== null) {
    console.log(`Proposed Quote: $${proposedPriceUsd} (Deviation: ${result.metrics.deviationPct}%)`);
  }
  console.log(`24h Volume: ${result.metrics.volume24hUsd !== null ? `$${Number(result.metrics.volume24hUsd).toLocaleString("en-US")}` : "N/A"}`);
  if (Array.isArray(cgData.topPools) && cgData.topPools.length > 0) {
    console.log(`Top Solana DEX Pools (${cgData.topPools.length}):`);
    for (const p of cgData.topPools) {
      console.log(`  * ${p.name}: reserve $${Math.round(p.reserveUsd).toLocaleString("en-US")}, 24h vol $${Math.round(p.volume24hUsd).toLocaleString("en-US")}`);
    }
  }
  console.log(`Mint Authority: ${result.metrics.mintAuthority || "Revoked (null)"}`);
  console.log(`Freeze Authority: ${result.metrics.freezeAuthority || "Revoked (null)"}`);
  console.log(`Flags (${result.flags.length}):`);
  for (const f of result.flags) {
    console.log(`  - [${f.severity}] ${f.code}: ${f.detail}`);
  }
  console.log(`Citations:`);
  for (const c of result.citations) {
    console.log(`  * ${c}`);
  }
  console.log(result.attribution);
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
