import test from "node:test";
import assert from "node:assert/strict";
import { evaluateGuardrail } from "../src/core.mjs";

const cleanSolana = {
  exists: true,
  isInitialized: true,
  slot: 305123456,
  mintAuthority: null,
  freezeAuthority: null,
  rpcUrl: "https://api.mainnet-beta.solana.com",
};

const cleanCg = {
  listed: true,
  mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  id: "jupiter-exchange-solana",
  symbol: "JUP",
  name: "Jupiter",
  priceUsd: 0.25,
  marketCapUsd: 750000000,
  volume24hUsd: 64000000,
  priceChange24hPct: 4.2,
  coingeckoUrl: "https://www.coingecko.com/en/coins/jupiter-exchange-solana",
  attribution: "Data provided by CoinGecko (https://www.coingecko.com/)",
};

test("ALLOW when authorities are revoked, volume healthy, and quote within deviation", () => {
  const res = evaluateGuardrail({
    cgData: cleanCg,
    solanaInfo: cleanSolana,
    proposedPriceUsd: 0.251,
    tradeAmountUsd: 5000,
    maxDeviationPct: 2.0,
  });
  assert.equal(res.verdict, "ALLOW");
  assert.equal(res.score, 100);
  assert.equal(res.flags.length, 0);
  assert.ok(res.attribution.includes("CoinGecko"));
});

test("BLOCK when proposed quote deviates beyond maxDeviationPct", () => {
  const res = evaluateGuardrail({
    cgData: cleanCg,
    solanaInfo: cleanSolana,
    proposedPriceUsd: 0.27,
    maxDeviationPct: 2.0,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.flags.some((f) => f.code === "PRICE_DEVIATION_EXCEEDED"));
});

test("BLOCK when SPL mintAuthority is active", () => {
  const res = evaluateGuardrail({
    cgData: cleanCg,
    solanaInfo: { ...cleanSolana, mintAuthority: "SomeAuthority11111111111111111111111111" },
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.flags.some((f) => f.code === "MINT_AUTHORITY_ACTIVE"));
});

test("WARN when SPL freezeAuthority is active", () => {
  const res = evaluateGuardrail({
    cgData: cleanCg,
    solanaInfo: { ...cleanSolana, freezeAuthority: "FreezeAuth1111111111111111111111111111" },
  });
  assert.equal(res.verdict, "WARN");
  assert.ok(res.flags.some((f) => f.code === "FREEZE_AUTHORITY_ACTIVE"));
});

test("WARN when 24h volume is below threshold", () => {
  const res = evaluateGuardrail({
    cgData: { ...cleanCg, volume24hUsd: 12000 },
    solanaInfo: cleanSolana,
  });
  assert.equal(res.verdict, "WARN");
  assert.ok(res.flags.some((f) => f.code === "LOW_24H_VOLUME"));
});

test("BLOCK when token is unlisted on CoinGecko", () => {
  const res = evaluateGuardrail({
    cgData: { listed: false, mint: "FakeMint111111111111111111111111111111111", attribution: "Data provided by CoinGecko" },
    solanaInfo: cleanSolana,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.flags.some((f) => f.code === "UNLISTED_ON_COINGECKO"));
});

test("BLOCK when trade exceeds 10% of deepest Solana DEX pool reserve", () => {
  const res = evaluateGuardrail({
    cgData: { ...cleanCg, topPools: [{ name: "TEST / SOL", reserveUsd: 40000, volume24hUsd: 80000 }] },
    solanaInfo: cleanSolana,
    tradeAmountUsd: 10000,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.flags.some((f) => f.code === "TRADE_EXCEEDS_10PCT_POOL_RESERVE"));
});
