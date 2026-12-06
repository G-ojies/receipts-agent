# Receipts

A token due-diligence agent for Solana that shows its work. Give it a ticker, a token address, or a wallet. It plans its own CoinGecko tool calls, writes a short memo (verdict plus 5 to 8 findings), and links every number in the memo to the exact API call it came from. Numbers it cannot trace are removed in code before you see them. Each memo is hashed and anchored on Solana devnet, so anyone can check it was not changed later.

Live: https://receipts-agent.vercel.app

Built from 1 Dec 2026 for the Long Tail hackathon (CoinGecko API x Superteam, AI Agents track).

## Who it is for

People who look at a Solana token before they buy it, and people who read other people's token write-ups. AI summaries of tokens are easy to get and hard to trust: they invent figures. Receipts makes the agent prove each figure, and lets a reader click any number to see the raw request and response behind it.

## What it does

1. **Plans.** An LLM planner (Groq, tool calling) decides which tools to call: search, coin data, onchain token data, holder distribution, top pools, daily OHLCV, top holders, category peers, Coin Insights. It calls independent tools in parallel.
2. **Checks coverage.** Code makes sure the essentials were fetched, whatever the planner did. If the LLM is down, a fixed plan finishes the job and calls already made are reused.
3. **Records receipts.** Every call is stored with its URL, time, raw response and the response's sha256. The model only sees fields read out of those raw responses.
4. **Derives ratios in code.** Liquidity to market cap, volume to liquidity, pool age, buy/sell ratio, window price change. Each derived value lists its formula and the receipt paths of its inputs.
5. **Runs rule checks in code.** Mint and freeze authority (read on chain from the mint account), honeypot flag, holder concentration, GT score, liquidity, pool age. Each check carries its meaning in code (for example, a higher GT score is better and an old pool is a sign of maturity), so the model only phrases it. The model's verdict can be raised by these checks, never lowered.
6. **Writes the memo.** The writer must tag every number with a receipt id, like `$3.09M [R3]`. It gets the derived ratios already rounded and tagged and may not compute its own.
7. **Validates every figure.** `lib/validator.js` parses the memo, finds each number, binds it to its citation, re-reads the cited raw response, and accepts the figure only if it matches within the rounding of how it was written (`$3.09M` matches 3,091,691; `$3.2M` does not). Unsupported figures are removed and listed. The writer gets one chance to fix failed sentences. A sentence that still holds an unsupported figure is dropped whole and listed under the memo.
8. **Anchors.** The memo, validation result and receipt list (with response hashes) are hashed. The hash goes on Solana devnet in a Memo-program transaction. The full bundle is stored in Vercel Blob. The verify page re-hashes it in your browser.

**Check my holdings** mode reads a wallet's SOL and SPL balances (Token and Token-2022) from Solana mainnet RPC, prices them with CoinGecko onchain data, then checks the largest positions.

**Watch mode** is a daily Vercel cron (`/api/watch`). It re-checks a short watchlist, stores each validated memo, and posts one brief on devnet whose hash covers every memo hash in it. The watch feed on the home page is read straight from the chain.

## Screenshots

![Memo with verified figures](docs/screenshots/memo.png)
![Receipt drawer for one figure](docs/screenshots/receipt.png)
![Validator removing a made-up figure](docs/screenshots/validator.png)
![Browser-side verification against devnet](docs/screenshots/verify.png)

## How CoinGecko API is used

All calls go through `lib/coingecko.js`. With `COINGECKO_API_KEY` set it uses `https://pro-api.coingecko.com/api/v3` (header `x-cg-pro-api-key`). Without a key it falls back to the public `https://api.coingecko.com/api/v3` and `https://api.geckoterminal.com/api/v2` (same CoinGecko onchain data). Responses are cached in memory for 10 minutes. The key never reaches the browser.

| Tool | Endpoint |
|---|---|
| search_coins | `GET /search?query=` |
| coin_data | `GET /coins/{id}` (no tickers, no community or developer data) |
| category_peers | `GET /coins/categories/list`, then `GET /coins/markets?category=&order=market_cap_desc` |
| coin_insights | `GET /insights?coin_id=` (Analyst plan and above) |
| onchain_token | `GET /onchain/networks/solana/tokens/{address}` |
| onchain_token_info | `GET /onchain/networks/solana/tokens/{address}/info` (holders, distribution, authorities, GT score) |
| top_pools | `GET /onchain/networks/solana/tokens/{address}/pools` |
| pool_ohlcv | `GET /onchain/networks/solana/pools/{pool}/ohlcv/day?limit=30` |
| top_holders | `GET /onchain/networks/solana/tokens/{address}/top_holders` (Analyst plan and above) |
| wallet pricing | `GET /onchain/networks/solana/tokens/multi/{addresses}` (30 per call) |

Without a pro key, `top_holders` and `coin_insights` are recorded as "unavailable" receipts and the memo says the data is missing instead of guessing.

## How Solana is used

- **Memo anchoring (devnet).** `lib/solana.js` builds and signs a Memo-program transaction with Node's built-in ed25519 (no web3 library). Memo text: `receipts/v1 memo sha256:<hash> <SYMBOL> <verdict>`. The verify page reads the transaction from devnet in the browser, loads the bundle, re-hashes it with WebCrypto, and checks each raw response against its sha256.
- **Watch briefs (devnet).** The daily brief is a Memo transaction too. The feed lists the payer's recent memos via `getSignaturesForAddress`, so the chain is the index.
- **Mint account reads (mainnet).** `getAccountInfo` (jsonParsed) tells a mint from a wallet and gives mint and freeze authority straight from chain.
- **Wallet balances (mainnet).** `getBalance` and `getTokenAccountsByOwner` for both token programs.

## Setup

Requires Node 20 or later.

```bash
cp .env.example .env     # fill in the keys you have
npm install
npm test                 # grounding validator tests (fixtures are real saved responses)
npm run dev              # http://localhost:3011
node --env-file=.env scripts/run.js JUP --no-anchor   # one run in the terminal
```

Environment variables (see `.env.example`):

- `COINGECKO_API_KEY`: optional; without it the public API is used.
- `GROQ_API_KEY`: LLM for planning and writing. Defaults: planner `qwen/qwen3.8-27b`, writer `openai/gpt-oss-120b`. Without any LLM key the fixed plan and a template memo are used, still validated.
- `LLM_PROVIDER=anthropic` with `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` swaps the provider (`lib/llm.js`).
- `SOLANA_PAYER_SECRET`: devnet keypair as a JSON array of 64 numbers. Fund it with devnet SOL. Without it memos are not anchored.
- `BLOB_READ_WRITE_TOKEN`: Vercel Blob store for bundles (permalinks and verify).
- `WATCHLIST` (max 3 entries), `CRON_SECRET`: watch mode. `WATCH_WEBHOOK_URL` optionally posts the brief to a Discord-style webhook.

Deploy: `vercel deploy --prod`. The cron in `vercel.json` runs `/api/watch` daily at 07:00 UTC.

## Limits

- The validator checks that a figure exists in the cited response. It does not check that the sentence describes it correctly (for example, which token a holder share belongs to). Receipts carry the token symbol to make that easier for the model, and the receipt drawer lets a reader check.
- Groq's free tier allows about 8,000 tokens per minute per model, so back-to-back runs can wait for the limit. The run log shows the wait.
- Wallets with thousands of token accounts are slow to read over public RPC.
- Not financial advice. The memo describes data and risks; it does not tell anyone to buy or sell.

Data by [CoinGecko API](https://www.coingecko.com/en/api).
