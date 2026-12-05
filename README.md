# MintScope — Token Due-Diligence Agent for Solana

A read-only agent that writes a **due-diligence memo for any Solana token**,
where **every figure is traceable to its data source**. Give it a mint
address (or a watchlist) and it gathers price + history, liquidity, holder
concentration, security flags and same-category comparables, then renders a
plain-language verdict with the scoring breakdown printed.

Built for the **Long Tail: AI Agents with CoinGecko Data** track
(CoinGecko + Superteam, Solana), 1–15 Dec 2026. Fresh build, Dec 2026.

> **Paper-only, read-only.** MintScope never trades, never signs a
> transaction, never moves funds. It only reads public data.

## What it does

```
$ node agent.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
# → Due-Diligence Memo — Bonk (BONK)
#   Verdict: CAUTION — 68/100
#   Price $0.00000165 · Market cap $145.16M · 24h volume $31.56M
#   Mint authority: RENOUNCED ✅ · Freeze authority: RENOUNCED ✅
#   DEX liquidity $607.7K across 30 pools (DexScreener)
#   ...full memo printed + saved to memos/bonk-2026-12-05.md
```

- **Single token:** `node agent.mjs <mint-address>`
- **Watchlist:** `node agent.mjs --watchlist watchlist.json`
- **Autonomous mode:** `node agent.mjs --watchlist watchlist.json --watch 60`
  re-runs the watchlist every 60 minutes, forever (Ctrl+C to stop).
- **Options:** `--out <dir>` (default `memos`), `--json`, `--quiet`, `--help`.

The verdict is a transparent rule-based score (0–100): security 40,
liquidity 25, holder concentration 20, trend 15. The memo prints the full
breakdown and every flag, so a reader can see exactly why. A live mint
authority caps the verdict at CAUTION; an unlisted token is flagged as
unverifiable and the memo runs on Solana RPC data alone. Stablecoins are
scored on peg stability instead of price trend (a flat price is the goal,
and issuer-held mint/freeze authority is by design). Missing data is
printed as **not available** — never invented.

## Setup

Requirements: **Node.js 22+** only. No dependencies to install, no API key,
no wallet, no build step.

```bash
git clone https://github.com/imam234919/mintscope.git
cd mintscope
node agent.mjs --help
node agent.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
```

Optional upgrades (copy `.env.example` to `.env`; never commit `.env`):

- `COINGECKO_API_KEY` — unlocks the CoinGecko Onchain endpoints (token
  info, pools). Without it, pool liquidity comes from DexScreener instead.
- `SOLANA_RPC_URL` — a dedicated RPC endpoint. The public RPC throttles
  `getTokenLargestAccounts`, so holder data is best-effort on the default.

## How CoinGecko API is used

Data by CoinGecko API. All calls use the **public, keyless** CoinGecko API
(`https://api.coingecko.com/api/v3`, no key, ~1.2s spacing, 429 backoff):

| Endpoint | What it powers |
| --- | --- |
| `GET /coins/solana/contract/{mint}` | Identity, price, market cap, FDV, 24h volume, 24h/7d/30d changes, ATH/ATL + dates, circulating/total/max supply, categories |
| `GET /coins/{id}/market_chart?days=30` | 30d price history (721 hourly points): 30d change, max drawdown, annualised volatility |
| `GET /coins/{id}/tickers` | Trading venues, DEX vs CEX 24h volume split, top venues |
| `GET /coins/markets?category={id}` | Same-category comparables (top 10 by market cap) + peer-median comparison |
| `GET /coins/categories/list` | Resolves category names ("Solana Meme") to IDs ("solana-meme-coins") |
| `GET /simple/price` | Quick price checks |

**Verified 2026-12-05:** the `/onchain/*` family (token info, token price,
pools, top holders) answers **401 "Requests without API key are not
allowed"** without a key. The agent therefore uses the public coin endpoints
above and only calls the Onchain endpoints when `COINGECKO_API_KEY` is set —
and says so in every memo. DEX pool liquidity comes from DexScreener's
public API instead (see below).

## How Solana is used

On-chain data comes from the Solana mainnet RPC (default
`https://api.mainnet-beta.solana.com`, no key, read-only JSON-RPC). This is
the security leg — no third party stands between the agent and the mint:

| Call | What it powers |
| --- | --- |
| `getAccountInfo` (mint, base64) | Parses the 82-byte SPL Mint account: **mint authority** (live vs renounced) and **freeze authority** (live vs renounced) |
| `getTokenSupply` | On-chain supply + decimals, cross-checked against CoinGecko's circulating supply |
| `getTokenLargestAccounts` | Top-20 holders → top-1 and top-10 share of supply (holder concentration) |

Known limitation: the public RPC throttles `getTokenLargestAccounts`
(persistent 429 during our 5 Dec runs). The agent retries with backoff and,
if it still fails, prints the holder section as "not available" and docks
the concentration points — it never guesses. A dedicated RPC
(`SOLANA_RPC_URL`) fixes it.

## Other data

- **DexScreener** public API (`GET /latest/dex/tokens/{mint}`, keyless):
  every Solana DEX pair for the token with liquidity (USD), 24h volume,
  price, market cap and FDV. Used for pool-level liquidity and the top-3
  pools table, attributed to DexScreener in the memo.

## Screenshots

Real output from the 5 Dec 2026 verification runs (see `RUN_LOG.md`):

![BONK memo — verdict and breakdown](screenshots/memo-bonk-verdict.png)
![BONK memo — liquidity and security sections](screenshots/memo-bonk-liquidity-security.png)
![Watchlist run summary](screenshots/watchlist-summary.png)

## Demo video

`demo.mp4` (under 3 minutes) shows the agent running end to end: a
single-token memo for BONK, then the full 5-token watchlist run, then the
watch mode starting its schedule. The terminal output in the video is the
real output of those runs.

## Project layout

```
agent.mjs            CLI entry (single mint / watchlist / watch mode)
src/
  coingecko.mjs      CoinGecko public client (+ optional key-gated Onchain)
  solana.mjs         Solana RPC client + SPL Mint account parser
  dexscreener.mjs    DexScreener public client (DEX pool liquidity)
  memo.mjs           Verdict scoring + Markdown memo renderer
  util.mjs           Formatting helpers
watchlist.json       Example watchlist (USDC, BONK, JUP, WIF, RAY)
memos/               Generated memos (samples committed)
RUN_LOG.md           Verification log with real numbers
```

## Attribution

Data by CoinGecko API. DEX pool data by DexScreener. On-chain data: Solana
mainnet RPC. This project is not affiliated with CoinGecko, DexScreener or
Solana.

## Disclaimer

Research output only, not financial advice. Figures are snapshots at
generation time and go stale fast; re-run before acting on them. MintScope
is read-only and paper-only — it never trades, signs transactions, or moves
funds.
