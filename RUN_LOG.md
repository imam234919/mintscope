# MintScope — Run Log (verification, real data)

Environment: Node.js 22.21.0, no API key, public Solana RPC
(`https://api.mainnet-beta.solana.com`). All runs 2026-12-05 UTC.
Market context that day: broad crash — every token below is −18% to −21%
in 24h. That is real market data, not a test fixture.

## 1. Single token — BONK

```
$ node agent.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
```

- **Verdict: CAUTION — 68/100** → `memos/bonk-2026-12-05.md`
- Price $0.00000165 · market cap $145.16M · FDV $145.16M · 24h volume $31.56M
- Change: 24h −20.2% · 7d −24.3% · 30d −45.9% · 30d max drawdown 46.0%
- Mint authority: RENOUNCED · freeze authority: RENOUNCED (both read
  on-chain from the 82-byte SPL Mint account)
- On-chain supply 87.99T — matches CoinGecko circulating supply
- DEX liquidity $607.7K across 30 Solana pools (DexScreener) · 24h DEX
  volume $1.19M · top pool Meteora $168.5K
- Comparables: Solana Meme top 10 (PENGU, TRUMP, BONK ← this token, WIF,
  USELESS, DOG, FARTCOIN, BAN, MELANIA, BABYDOGE); BONK at 2.26x the peer
  median market cap
- Score breakdown: security 40/40 (20+15+5), liquidity 25/25, holders 0/20
  (unavailable — see §5), trend 3/15

## 2. Watchlist — 5 tokens, 5/5 ok

```
$ node agent.mjs --watchlist watchlist.json --quiet
```

| Token | Verdict | Score | Price | Market cap | 24h |
| --- | --- | --- | --- | --- | --- |
| USDC | CAUTION | 58/100 | $0.999422 | $68.30B | +0.0% |
| BONK | CAUTION | 68/100 | $0.00000165 | $145.16M | −20.2% |
| JUP | CAUTION | 63/100 | $0.187786 | $622.50M | −20.9% |
| WIF | CAUTION | 68/100 | $0.111292 | $111.17M | −18.4% |
| RAY | CAUTION | 63/100 | $1.0380 | $279.90M | −20.2% |

Full output: `memos/watchlist-run-2026-12-05.txt`. Individual memos in
`memos/`. All five mint + freeze authorities renounced on-chain. DEX
liquidity (DexScreener): JUP $2.39M, WIF $3.31M, RAY $10.63M across 30
pools each.

### USDC note — stablecoin scoring fix (found by this run)

The first watchlist run scored USDC **AVOID 28/100**: a stablecoin was
penalised for a flat price and for issuer-held mint/freeze authority —
both of which are by design for a regulated stablecoin. Fixed in
`src/memo.mjs`: stablecoins are now scored on **peg stability**
(USDC: 30d change −0.0%, 30d drawdown 0.1%) and issuer-held authorities
earn partial credit with an explicit flag. Re-run: **USDC CAUTION 58/100**.
The memo also flags, correctly, that on-chain Solana supply (8.11B)
differs from CoinGecko circulating supply (68.34B, multichain total) by
88.1% — the cross-check works as intended for multichain tokens.

## 3. Unlisted / non-mint fallback

```
$ node agent.mjs 11111111111111111111111111111111
```

System program address (not a token mint) → **AVOID 0/100**,
`memos/unknown-2026-12-05.md`. Every section degrades gracefully:
"Not listed on CoinGecko", "Account exists but is not an SPL token mint
(owner: NativeLoader…)", "DexScreener $0.00 across 0 pools", "No SPL mint
at this address, so no holders to measure." Nothing invented.

## 4. Autonomous watch mode

```
$ node agent.mjs --watchlist watchlist.json --watch 1 --quiet
```

Cycle #1 completed the full 5-token watchlist on schedule
(2026-12-05T02:19–02:22Z, same verdicts as §2), printed
"Next run in 1 min (at 2026-12-05T02:22:25.122Z)", and cycle #2 started
on time. Full proof in `/tmp/watch-proof3.txt` (2 cycle headers).
Production use: `--watch 60` (hourly) or `--watch 360` (6-hourly).
An earlier attempt without fetch timeouts stalled mid-cycle on a hung
RPC connection; fixed by bounding every fetch (30s CoinGecko/RPC, 15s
DexScreener), after which the 2-cycle proof completed.

## 5. Known limitations (honest)

- **Holder concentration unavailable in all runs so far.** The public
  Solana RPC persistently rate-limits `getTokenLargestAccounts` (HTTP 429,
  "Too many requests for a specific RPC call") for this egress IP, and the
  call occasionally fails at the network level. The agent retries 4x with
  backoff, then prints the section as "not available" and docks the 20
  concentration points. A dedicated RPC via `SOLANA_RPC_URL` fixes it.
  The two fallback public RPCs tested (publicnode, ankr) block the method
  outright.
- **CoinGecko Onchain endpoints need a key.** `/onchain/*` returns 401
  without one (verified 2026-12-05). Pool liquidity therefore comes from
  DexScreener's public API; the CoinGecko Onchain path activates only with
  `COINGECKO_API_KEY` set.
- CoinGecko public API without a key is ~10–30 calls/min; the agent spaces
  calls ~1.2s apart with 429 backoff. One watchlist cycle (5 tokens) takes
  ~3 minutes, mostly RPC holder retries.
