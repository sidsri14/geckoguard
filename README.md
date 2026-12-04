# GeckoGuard — Grounded Solana Agentic Trade & Token Guardrail

Built for the **Long Tail: AI Agents with CoinGecko Data** Solana hackathon.

GeckoGuard prevents autonomous AI agents from executing bad, manipulated, or rug-prone Solana token trades by combining **live CoinGecko market truth** with **live Solana Mainnet RPC on-chain authority inspection** (`mintAuthority`, `freezeAuthority`, `slot`).

## How CoinGecko API is used
- Queries `GET /api/v3/coins/solana/contract/{mint}` (or `https://pro-api.coingecko.com/api/v3` when `COINGECKO_API_KEY` is configured) for live USD spot price, 24h volume, market cap, FDV, and 24h price change.
- Optionally enriches with `GET /api/v3/onchain/networks/solana/tokens/{mint}/pools` when a Pro/Analyst key is provided.
- Compares any proposed agent swap/execution quote against CoinGecko's live spot price and 24h liquidity depth before allowing execution.
- Data provided by [CoinGecko](https://www.coingecko.com/).

## How Solana is used
- Connects to Solana Mainnet JSON-RPC (`getAccountInfo` with `jsonParsed` encoding) to inspect live SPL token mint state (`mintAuthority`, `freezeAuthority`, `decimals`, `supply`, `isInitialized`, and exact `context.slot`).
- Supports Phantom/Solflare wallet connection (`window.solana`) in the live web dashboard.

## Screenshots

![Overview](docs/screenshots/01-overview.png)
![Live Dashboard ALLOW](docs/screenshots/02-live-allow.png)
![CLI BLOCK Guardrail](docs/screenshots/03-cli-block.png)
![MCP Server and Tests](docs/screenshots/04-mcp-tests.png)

## Setup & Usage
```bash
cp .env.example .env
npm test
node src/cli.mjs audit JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --price 0.25 --max-dev 2.0
```

### MCP Server Mode
Run `npm run mcp` (`node src/mcp.mjs`) to expose `audit_solana_token` and `check_agent_trade_guardrail` over stdio JSON-RPC.
