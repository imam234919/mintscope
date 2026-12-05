// MintScope — DexScreener client (public, keyless, no signup).
//
// DexScreener's public API answers without any key:
//   GET https://api.dexscreener.com/latest/dex/tokens/{address}
// It returns every DEX pair for a token with liquidity (USD), 24h volume,
// price, market cap and FDV. We use it for the one thing CoinGecko's
// keyless endpoints do NOT give us: pool-level DEX liquidity. Every figure
// is attributed to DexScreener in the memo. If the endpoint is down, the
// memo says so — nothing is invented.

import { sleep } from "./util.mjs";

const BASE = "https://api.dexscreener.com/latest/dex";

export async function getPairsByToken(mint, { tries = 3 } = {}) {
  const url = `${BASE}/tokens/${mint}`;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      // Bound each attempt: a hung connection must not stall the agent.
      const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
      if (res.status === 429) {
        if (attempt < tries) { await sleep(5000 * attempt); continue; }
        throw new Error("DexScreener rate-limited (429)");
      }
      if (!res.ok) throw new Error(`DexScreener HTTP ${res.status}`);
      const d = await res.json();
      const pairs = (d.pairs || []).filter((p) => p.chainId === "solana");
      const totalLiquidity = pairs.reduce((s, p) => s + (Number(p.liquidity?.usd) || 0), 0);
      const totalVol24 = pairs.reduce((s, p) => s + (Number(p.volume?.h24) || 0), 0);
      const sorted = [...pairs].sort(
        (a, b) => (Number(b.liquidity?.usd) || 0) - (Number(a.liquidity?.usd) || 0),
      );
      return { available: true, pairs: sorted, totalLiquidity, totalVol24, note: null };
    } catch (e) {
      if (attempt < tries) { await sleep(3000 * attempt); continue; }
      return { available: false, pairs: [], totalLiquidity: null, totalVol24: null, note: `DexScreener data not available (${e.message}).` };
    }
  }
  return { available: false, pairs: [], totalLiquidity: null, totalVol24: null, note: "DexScreener data not available." };
}
