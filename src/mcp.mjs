#!/usr/bin/env node
/**
 * Minimal zero-dependency stdio MCP server exposing GeckoGuard tools for AI agents.
 */
import readline from "node:readline";
import { fetchCoinGeckoToken, fetchSolanaMintInfo, evaluateGuardrail } from "./core.mjs";

const TOOLS = [
  {
    name: "audit_solana_token",
    description: "Run a grounded Solana token due-diligence audit combining CoinGecko market data and live Solana Mainnet RPC mint/freeze authority inspection.",
    inputSchema: {
      type: "object",
      properties: {
        mint: { type: "string", description: "Solana SPL token mint address" },
      },
      required: ["mint"],
    },
  },
  {
    name: "check_agent_trade_guardrail",
    description: "Evaluate whether an autonomous agent should execute a Solana token trade based on CoinGecko spot price deviation, 24h liquidity, and SPL mint/freeze authorities.",
    inputSchema: {
      type: "object",
      properties: {
        mint: { type: "string", description: "Solana SPL token mint address" },
        proposedPriceUsd: { type: "number", description: "Quoted execution price in USD" },
        tradeAmountUsd: { type: "number", description: "Optional trade size in USD" },
        maxDeviationPct: { type: "number", description: "Maximum allowed deviation from CoinGecko spot price (default 2.0)" },
      },
      required: ["mint", "proposedPriceUsd"],
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;

  if (method === "initialize") {
    return send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "geckoguard", version: "1.0.0" },
      },
    });
  }

  if (method === "tools/list") {
    return send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
  }

  if (method === "tools/call") {
    try {
      const args = params?.arguments || {};
      const [cgData, solanaInfo] = await Promise.all([
        fetchCoinGeckoToken(args.mint),
        fetchSolanaMintInfo(args.mint),
      ]);
      const guardrail = evaluateGuardrail({
        cgData,
        solanaInfo,
        proposedPriceUsd: args.proposedPriceUsd ?? null,
        tradeAmountUsd: args.tradeAmountUsd ?? null,
        maxDeviationPct: args.maxDeviationPct ?? 2.0,
      });
      return send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ token: cgData, solana: solanaInfo, guardrail }, null, 2) }],
        },
      });
    } catch (err) {
      return send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: err.message }],
        },
      });
    }
  }

  if (id !== undefined) {
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});
