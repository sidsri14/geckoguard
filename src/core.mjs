/**
 * Core CoinGecko + Solana RPC data fetchers and deterministic guardrail evaluator.
 */

const DEFAULT_SOLANA_RPC = "https://api.mainnet-beta.solana.com";

export async function fetchCoinGeckoToken(mint, apiKey = process.env.COINGECKO_API_KEY) {
  const baseUrl = apiKey
    ? "https://pro-api.coingecko.com/api/v3"
    : "https://api.coingecko.com/api/v3";
  const headers = apiKey ? { "x-cg-pro-api-key": apiKey } : {};
  const contractUrl = `${baseUrl}/coins/solana/contract/${encodeURIComponent(mint)}`;

  const res = await fetch(contractUrl, { headers });
  if (res.status === 404) {
    return {
      listed: false,
      mint,
      sourceUrl: contractUrl,
      attribution: "Data provided by CoinGecko (https://www.coingecko.com/)",
    };
  }
  if (!res.ok) {
    throw new Error(`CoinGecko API error ${res.status} for ${mint}`);
  }
  const data = await res.json();

  let topPools = [];
  if (apiKey) {
    try {
      const poolsUrl = `${baseUrl}/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools`;
      const poolsRes = await fetch(poolsUrl, { headers });
      if (poolsRes.ok) {
        const poolsJson = await poolsRes.json();
        topPools = (poolsJson.data || []).slice(0, 3).map((p) => ({
          name: p.attributes?.name || p.id,
          reserveUsd: Number(p.attributes?.reserve_in_usd || 0),
          volume24hUsd: Number(p.attributes?.volume_usd?.h24 || 0),
        }));
      }
    } catch {
      // Non-fatal: fall back to core contract market data
    }
  }

  return {
    listed: true,
    mint,
    id: data.id,
    symbol: (data.symbol || "").toUpperCase(),
    name: data.name,
    priceUsd: data.market_data?.current_price?.usd ?? null,
    marketCapUsd: data.market_data?.market_cap?.usd ?? null,
    fdvUsd: data.market_data?.fully_diluted_valuation?.usd ?? null,
    volume24hUsd: data.market_data?.total_volume?.usd ?? null,
    priceChange24hPct: data.market_data?.price_change_percentage_24h ?? null,
    categories: data.categories || [],
    coingeckoUrl: `https://www.coingecko.com/en/coins/${data.id}`,
    sourceUrl: contractUrl,
    topPools,
    attribution: "Data provided by CoinGecko (https://www.coingecko.com/)",
  };
}

export async function fetchSolanaMintInfo(mint, rpcUrl = process.env.SOLANA_RPC_URL || DEFAULT_SOLANA_RPC) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: [mint, { encoding: "jsonParsed" }],
    }),
  });
  if (!res.ok) {
    throw new Error(`Solana RPC error ${res.status}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(`Solana RPC returned error: ${json.error.message}`);
  }
  const value = json.result?.value;
  const info = value?.data?.parsed?.info || null;
  return {
    exists: Boolean(value),
    slot: json.result?.context?.slot ?? null,
    ownerProgram: value?.owner ?? null,
    isInitialized: info?.isInitialized ?? false,
    decimals: info?.decimals ?? null,
    supplyRaw: info?.supply ?? null,
    mintAuthority: info?.mintAuthority ?? null,
    freezeAuthority: info?.freezeAuthority ?? null,
    rpcUrl,
  };
}

export function evaluateGuardrail({
  cgData,
  solanaInfo,
  proposedPriceUsd = null,
  tradeAmountUsd = null,
  maxDeviationPct = 2.0,
  minDailyVolumeUsd = 50000,
  minPoolReserveUsd = 25000,
}) {
  const flags = [];
  let score = 100;

  if (!solanaInfo?.exists || !solanaInfo?.isInitialized) {
    flags.push({
      code: "INVALID_SOLANA_MINT",
      severity: "BLOCK",
      detail: "Account does not exist or is not an initialized SPL token mint on Solana.",
    });
    score -= 60;
  }

  if (solanaInfo?.mintAuthority) {
    flags.push({
      code: "MINT_AUTHORITY_ACTIVE",
      severity: "BLOCK",
      detail: `Mint authority is still active (${solanaInfo.mintAuthority}); supply can be inflated arbitrarily.`,
    });
    score -= 40;
  }

  if (solanaInfo?.freezeAuthority) {
    flags.push({
      code: "FREEZE_AUTHORITY_ACTIVE",
      severity: "WARN",
      detail: `Freeze authority is active (${solanaInfo.freezeAuthority}); token accounts can be frozen.`,
    });
    score -= 20;
  }

  if (!cgData?.listed || cgData.priceUsd === null || cgData.priceUsd === undefined) {
    flags.push({
      code: "UNLISTED_ON_COINGECKO",
      severity: "BLOCK",
      detail: "Token has no verified live market price on CoinGecko.",
    });
    score -= 50;
  } else {
    const vol = Number(cgData.volume24hUsd || 0);
    if (vol < minDailyVolumeUsd) {
      flags.push({
        code: "LOW_24H_VOLUME",
        severity: "WARN",
        detail: `24h volume ($${vol.toLocaleString("en-US")}) is below minimum threshold ($${minDailyVolumeUsd.toLocaleString("en-US")}).`,
      });
      score -= 15;
    }

    if (tradeAmountUsd !== null && vol > 0 && tradeAmountUsd > vol * 0.05) {
      flags.push({
        code: "TRADE_EXCEEDS_5PCT_VOLUME",
        severity: "WARN",
        detail: `Proposed trade ($${tradeAmountUsd}) exceeds 5% of 24h market volume ($${vol.toLocaleString("en-US")}).`,
      });
      score -= 15;
    }

    if (Math.abs(Number(cgData.priceChange24hPct || 0)) >= 35) {
      flags.push({
        code: "HIGH_VOLATILITY_24H",
        severity: "WARN",
        detail: `24h price change is ${cgData.priceChange24hPct.toFixed(2)}%.`,
      });
      score -= 10;
    }

    if (Array.isArray(cgData.topPools) && cgData.topPools.length > 0) {
      const maxReserve = Math.max(...cgData.topPools.map((p) => Number(p.reserveUsd || 0)));
      if (maxReserve < minPoolReserveUsd) {
        flags.push({
          code: "THIN_DEX_POOL_RESERVE",
          severity: "WARN",
          detail: `Deepest Solana DEX pool reserve ($${Math.round(maxReserve).toLocaleString("en-US")}) is below $${minPoolReserveUsd.toLocaleString("en-US")}.`,
        });
        score -= 15;
      }
      if (tradeAmountUsd !== null && maxReserve > 0 && tradeAmountUsd > maxReserve * 0.1) {
        flags.push({
          code: "TRADE_EXCEEDS_10PCT_POOL_RESERVE",
          severity: "BLOCK",
          detail: `Proposed trade ($${tradeAmountUsd}) exceeds 10% of deepest Solana DEX pool reserve ($${Math.round(maxReserve).toLocaleString("en-US")}).`,
        });
        score -= 35;
      }
    }
  }

  let deviationPct = null;
  if (
    proposedPriceUsd !== null &&
    proposedPriceUsd !== undefined &&
    cgData?.priceUsd > 0
  ) {
    deviationPct = ((proposedPriceUsd - cgData.priceUsd) / cgData.priceUsd) * 100;
    if (Math.abs(deviationPct) > maxDeviationPct) {
      flags.push({
        code: "PRICE_DEVIATION_EXCEEDED",
        severity: "BLOCK",
        detail: `Proposed quote ($${proposedPriceUsd}) deviates ${deviationPct.toFixed(2)}% from CoinGecko spot ($${cgData.priceUsd}), exceeding ±${maxDeviationPct}% limit.`,
      });
      score -= 40;
    }
  }

  score = Math.max(0, Math.min(100, score));
  const hasBlock = flags.some((f) => f.severity === "BLOCK");
  const hasWarn = flags.some((f) => f.severity === "WARN");
  const verdict = hasBlock ? "BLOCK" : hasWarn ? "WARN" : "ALLOW";

  return {
    verdict,
    score,
    flags,
    metrics: {
      spotPriceUsd: cgData?.priceUsd ?? null,
      proposedPriceUsd,
      deviationPct: deviationPct !== null ? Number(deviationPct.toFixed(4)) : null,
      volume24hUsd: cgData?.volume24hUsd ?? null,
      marketCapUsd: cgData?.marketCapUsd ?? null,
      mintAuthority: solanaInfo?.mintAuthority ?? null,
      freezeAuthority: solanaInfo?.freezeAuthority ?? null,
      solanaSlot: solanaInfo?.slot ?? null,
    },
    citations: [
      cgData?.coingeckoUrl || cgData?.sourceUrl || "https://www.coingecko.com/",
      `Solana RPC (${solanaInfo?.rpcUrl || DEFAULT_SOLANA_RPC}) slot ${solanaInfo?.slot ?? "unknown"}`,
    ],
    attribution: cgData?.attribution || "Data provided by CoinGecko (https://www.coingecko.com/)",
  };
}
