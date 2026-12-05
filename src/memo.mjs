// MintScope — memo builder.
//
// Takes the gathered data (CoinGecko public API + Solana RPC) and writes a
// due-diligence memo in which EVERY figure cites its source. The verdict is
// a transparent rule-based score (0-100) with the breakdown printed, so a
// reader can see exactly why. Nothing is invented: a missing data point is
// printed as "not available" and lowers the score's confidence, it is never
// filled in with a guess.
//
// Score (100 pts):
//   Security (on-chain, 40): mint authority renounced 20, freeze authority
//     renounced 15, on-chain supply matches CoinGecko supply 5.
//   Liquidity (25): 24h volume >= $1M 15 / >= $100K 10 / >= $10K 5;
//     24h volume / market cap >= 5% 5 / >= 1% 3; >= 5 trading venues 5.
//   Concentration (20): top-10 holders < 30% of supply 20 / < 50% 12 /
//     < 70% 5; top-1 holder > 20% costs 5. Unavailable holder data = 0
//     and the memo says so.
//   Trend (15): 30d change > 0 8, 7d change > 0 4, 30d max drawdown < 50% 3.
// Verdict: >= 70 PASS (with listed caveats) · 40-69 CAUTION · < 40 AVOID.
// Hard caps: a live mint authority caps the verdict at CAUTION (except for
// stablecoins, where issuer-held authority is by design); a token CoinGecko
// does not list caps it at CAUTION (unverifiable) and the memo runs on RPC
// data alone. Stablecoins are scored on peg stability instead of price
// trend, and issuer-held mint/freeze authority earns partial credit.

import { fmtNum, fmtPct, fmtPrice, fmtSupply, fmtUSD, isoNow, shortAddr } from "./util.mjs";

const KNOWN_DEX = ["raydium", "orca", "meteora", "jupiter", "pump.fun", "pumpfun", "lifinity", "saros", "dexlab"];

function classifyVenue(name) {
  const n = (name || "").toLowerCase();
  return KNOWN_DEX.some((d) => n.includes(d)) ? "DEX" : "CEX";
}

export function scoreToken(input) {
  const { cg, sol, holders, tickers, chartStats, dex } = input;
  const md = cg?.market_data || null;
  let score = 0;
  const breakdown = [];
  const flags = [];

  // Stablecoins play by different rules: a flat price is the goal, and the
  // issuer holds mint/freeze authority by design (regulated stablecoins).
  // Penalising those as if they were a meme token would be wrong, so a
  // stablecoin is scored on peg stability instead of price trend, and
  // issuer-held authorities earn partial credit with an explicit note.
  const isStablecoin =
    (cg?.categories || []).some((c) => c.toLowerCase().includes("stablecoin")) ||
    (md?.current_price?.usd >= 0.98 && md?.current_price?.usd <= 1.02 &&
      Math.abs(md?.price_change_percentage_30d || 0) < 1);
  if (isStablecoin) {
    flags.push("Stablecoin profile: mint/freeze authorities are issuer-held by design (e.g. Circle for USDC). Centralisation risk is inherent — check the issuer's attestations, not just this memo.");
  }

  // --- Security (40) ---
  if (sol?.parsed) {
    if (sol.parsed.mintAuthorityRenounced) {
      score += 20;
      breakdown.push(["Mint authority renounced (on-chain)", 20]);
    } else if (isStablecoin) {
      score += 10;
      breakdown.push(["Mint authority issuer-held (expected for a stablecoin)", 10]);
    } else {
      flags.push("MINT AUTHORITY LIVE — new tokens can still be minted, supply can inflate.");
      breakdown.push(["Mint authority still live (on-chain)", 0]);
    }
    if (sol.parsed.freezeAuthorityRenounced) {
      score += 15;
      breakdown.push(["Freeze authority renounced (on-chain)", 15]);
    } else if (isStablecoin) {
      score += 8;
      breakdown.push(["Freeze authority issuer-held (expected for a stablecoin)", 8]);
    } else {
      flags.push("FREEZE AUTHORITY LIVE — holder accounts can be frozen by the authority.");
      breakdown.push(["Freeze authority still live (on-chain)", 0]);
    }
    if (md && sol.supply) {
      const cgSupply = md.circulating_supply;
      const rpcSupply = sol.supply.uiAmount;
      if (cgSupply && rpcSupply) {
        const diff = Math.abs(cgSupply - rpcSupply) / Math.max(cgSupply, rpcSupply);
        if (diff < 0.01) {
          score += 5;
          breakdown.push(["On-chain supply matches CoinGecko circulating supply", 5]);
        } else {
          flags.push(`On-chain supply (${fmtSupply(rpcSupply)}) differs from CoinGecko circulating supply (${fmtSupply(cgSupply)}) by ${(diff * 100).toFixed(1)}%.`);
          breakdown.push(["On-chain supply differs from CoinGecko supply", 0]);
        }
      }
    }
  } else {
    flags.push("Mint account could not be read on-chain; security checks skipped.");
    breakdown.push(["Mint account not readable on-chain", 0]);
  }

  // --- Liquidity (25) ---
  const vol24 = md?.total_volume?.usd ?? null;
  const mcap = md?.market_cap?.usd ?? null;
  if (vol24 !== null) {
    if (vol24 >= 1e6) { score += 15; breakdown.push(["24h volume >= $1M", 15]); }
    else if (vol24 >= 1e5) { score += 10; breakdown.push(["24h volume >= $100K", 10]); }
    else if (vol24 >= 1e4) { score += 5; breakdown.push(["24h volume >= $10K", 5]); }
    else { flags.push(`Thin trading: 24h volume is only ${fmtUSD(vol24)}.`); breakdown.push(["24h volume < $10K", 0]); }
    if (mcap && mcap > 0) {
      const ratio = vol24 / mcap;
      if (ratio >= 0.05) { score += 5; breakdown.push(["24h volume / market cap >= 5%", 5]); }
      else if (ratio >= 0.01) { score += 3; breakdown.push(["24h volume / market cap >= 1%", 3]); }
      else { breakdown.push(["24h volume / market cap < 1% (illiquid vs size)", 0]); }
    }
  } else {
    breakdown.push(["No 24h volume data (token may be unlisted)", 0]);
  }
  const venues = tickers?.tickers?.length ?? 0;
  if (venues >= 5) { score += 5; breakdown.push([`${venues} trading venues listed`, 5]); }
  else if (venues >= 2) { score += 3; breakdown.push([`${venues} trading venues listed`, 3]); }
  else { breakdown.push(["Fewer than 2 trading venues listed", 0]); }
  if (dex?.available && dex.totalLiquidity !== null) {
    if (dex.totalLiquidity < 50000) {
      flags.push(`Thin on-chain liquidity: total DEX liquidity is only ${fmtUSD(dex.totalLiquidity)} across ${dex.pairs.length} pools (DexScreener).`);
    }
  }

  // --- Concentration (20) ---
  if (holders?.available && holders.holders.length > 0 && sol?.supply?.uiAmount) {
    const top = holders.holders.slice(0, 10);
    const top10 = top.reduce((s, h) => s + (h.share || 0), 0);
    const top1 = holders.holders[0]?.share || 0;
    if (top10 < 30) { score += 20; breakdown.push([`Top-10 holders hold ${top10.toFixed(1)}% of supply`, 20]); }
    else if (top10 < 50) { score += 12; breakdown.push([`Top-10 holders hold ${top10.toFixed(1)}% of supply`, 12]); }
    else if (top10 < 70) { score += 5; breakdown.push([`Top-10 holders hold ${top10.toFixed(1)}% of supply`, 5]); }
    else { flags.push(`Holder concentration is high: top-10 hold ${top10.toFixed(1)}% of supply.`); breakdown.push([`Top-10 holders hold ${top10.toFixed(1)}% of supply`, 0]); }
    if (top1 > 20) {
      score = Math.max(0, score - 5);
      flags.push(`Single largest holder controls ${top1.toFixed(1)}% of supply.`);
      breakdown.push(["Largest single holder > 20% (-5)", -5]);
    }
  } else {
    flags.push("Holder concentration unknown (public RPC rate-limited or unavailable).");
    breakdown.push(["Holder data not available", 0]);
  }

  // --- Trend (15) ---
  // Stablecoins are scored on peg stability instead of price gains.
  if (md) {
    const chg30 = md.price_change_percentage_30d;
    const chg7 = md.price_change_percentage_7d;
    if (isStablecoin) {
      if (chg30 !== null && chg30 !== undefined) {
        if (Math.abs(chg30) < 1) { score += 8; breakdown.push([`Peg held: 30d change ${fmtPct(chg30)}`, 8]); }
        else { flags.push(`Peg wobble: 30d change ${fmtPct(chg30)}.`); breakdown.push([`30d change ${fmtPct(chg30)} (peg wobble)`, 0]); }
      }
      if (chg7 !== null && chg7 !== undefined) {
        if (Math.abs(chg7) < 0.5) { score += 4; breakdown.push([`Peg held: 7d change ${fmtPct(chg7)}`, 4]); }
        else { breakdown.push([`7d change ${fmtPct(chg7)}`, 0]); }
      }
      if (chartStats?.maxDrawdown30d !== null && chartStats?.maxDrawdown30d !== undefined) {
        if (chartStats.maxDrawdown30d < 2) { score += 3; breakdown.push([`30d max drawdown ${chartStats.maxDrawdown30d.toFixed(1)}% (peg steady)`, 3]); }
        else { flags.push(`Peg drawdown: ${chartStats.maxDrawdown30d.toFixed(1)}% from the 30d high.`); breakdown.push([`30d max drawdown ${chartStats.maxDrawdown30d.toFixed(1)}%`, 0]); }
      }
      return finishScore();
    }
    if (chg30 !== null && chg30 !== undefined) {
      if (chg30 > 0) { score += 8; breakdown.push([`30d price change ${fmtPct(chg30)}`, 8]); }
      else { breakdown.push([`30d price change ${fmtPct(chg30)}`, 0]); }
    }
    if (chg7 !== null && chg7 !== undefined) {
      if (chg7 > 0) { score += 4; breakdown.push([`7d price change ${fmtPct(chg7)}`, 4]); }
      else { breakdown.push([`7d price change ${fmtPct(chg7)}`, 0]); }
    }
    if (chartStats?.maxDrawdown30d !== null && chartStats?.maxDrawdown30d !== undefined) {
      if (chartStats.maxDrawdown30d < 50) { score += 3; breakdown.push([`30d max drawdown ${chartStats.maxDrawdown30d.toFixed(1)}%`, 3]); }
      else { flags.push(`Deep 30d drawdown: ${chartStats.maxDrawdown30d.toFixed(1)}% from the 30d high.`); breakdown.push([`30d max drawdown ${chartStats.maxDrawdown30d.toFixed(1)}%`, 0]); }
    }
  }

  function finishScore() {
    score = Math.max(0, Math.min(100, score));
    let verdict = score >= 70 ? "PASS" : score >= 40 ? "CAUTION" : "AVOID";
    if (sol?.parsed && !sol.parsed.mintAuthorityRenounced && !isStablecoin && verdict === "PASS") verdict = "CAUTION";
    if (!cg && verdict === "PASS") verdict = "CAUTION";
    if (!cg) flags.push("Token is NOT listed on CoinGecko — price, volume and category data are unavailable; memo runs on Solana RPC data alone.");
    return { score, verdict, breakdown, flags };
  }

  return finishScore();
}

export function chartStatsFromPrices(prices) {
  if (!prices || prices.length < 2) return { change30d: null, maxDrawdown30d: null, volatility: null, points: 0 };
  const first = prices[0][1];
  const last = prices[prices.length - 1][1];
  let peak = first;
  let maxDd = 0;
  const daily = [];
  for (const [, p] of prices) {
    if (p > peak) peak = p;
    const dd = ((peak - p) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
  }
  // Daily returns volatility (std dev of log returns, hourly sampled -> rough).
  let sum = 0, sumSq = 0, n = 0;
  for (let i = 1; i < prices.length; i++) {
    const r = Math.log(prices[i][1] / prices[i - 1][1]);
    if (Number.isFinite(r)) { sum += r; sumSq += r * r; n++; }
  }
  const mean = n ? sum / n : 0;
  const vol = n ? Math.sqrt(Math.max(0, sumSq / n - mean * mean)) * Math.sqrt(24 * 365) * 100 : null;
  void daily;
  return {
    change30d: ((last - first) / first) * 100,
    maxDrawdown30d: maxDd,
    volatility: vol,
    points: prices.length,
  };
}

export function buildMemo(input) {
  const { mint, label, cg, chart, chartStats, tickers, peers, peerCategory, peerCategoryName, sol, holders, pools, dex } = input;
  const md = cg?.market_data || null;
  const name = cg?.name || label || "Unknown token";
  const symbol = (cg?.symbol || label || "?").toUpperCase();
  const { score, verdict, breakdown, flags } = scoreToken(input);
  const ts = isoNow();

  const dexTickers = (tickers?.tickers || []).filter((t) => classifyVenue(t.market?.name) === "DEX");
  const cexTickers = (tickers?.tickers || []).filter((t) => classifyVenue(t.market?.name) === "CEX");
  const dexVol = dexTickers.reduce((s, t) => s + (Number(t.converted_volume?.usd) || 0), 0);
  const cexVol = cexTickers.reduce((s, t) => s + (Number(t.converted_volume?.usd) || 0), 0);

  const L = [];
  L.push(`# Due-Diligence Memo — ${name} (${symbol})`);
  L.push(``);
  L.push(`- **Mint:** \`${mint}\``);
  L.push(`- **Generated:** ${ts} (UTC) by MintScope — read-only, paper-only, no trading, no signing.`);
  L.push(`- **Verdict: ${verdict} — ${score}/100**`);
  L.push(``);
  if (flags.length) {
    L.push(`## Flags`);
    for (const f of flags) L.push(`- ⚠️ ${f}`);
    L.push(``);
  }
  L.push(`## Verdict breakdown (${score}/100)`);
  for (const [text, pts] of breakdown) L.push(`- ${pts >= 0 ? "+" : ""}${pts} — ${text}`);
  L.push(``);

  L.push(`## Price & market (CoinGecko)`);
  if (md) {
    L.push(`- **Price:** ${fmtPrice(md.current_price?.usd)} (last updated ${md.last_updated || "n/a"})`);
    L.push(`- **Market cap:** ${fmtUSD(md.market_cap?.usd)} · **FDV:** ${fmtUSD(md.fully_diluted_valuation?.usd)}`);
    L.push(`- **24h volume:** ${fmtUSD(md.total_volume?.usd)} (${mcapRatio(md)})`);
    L.push(`- **Change:** 24h ${fmtPct(md.price_change_percentage_24h)} · 7d ${fmtPct(md.price_change_percentage_7d)} · 30d ${fmtPct(md.price_change_percentage_30d)}`);
    L.push(`- **ATH:** ${fmtPrice(md.ath?.usd)} on ${String(md.ath_date?.usd || "n/a").slice(0, 10)} · **ATL:** ${fmtPrice(md.atl?.usd)} on ${String(md.atl_date?.usd || "n/a").slice(0, 10)}`);
    L.push(`- **Supply:** circulating ${fmtSupply(md.circulating_supply)} · total ${fmtSupply(md.total_supply)} · max ${md.max_supply ? fmtSupply(md.max_supply) : "uncapped"}`);
    L.push(`- **Categories:** ${(cg.categories || []).join(", ") || "none listed"}`);
  } else {
    L.push(`- Not listed on CoinGecko — no price, market cap, volume or category data available.`);
  }
  L.push(``);

  L.push(`## History & volatility (CoinGecko market_chart, 30d)`);
  if (chartStats && chartStats.points > 0) {
    L.push(`- **Data points:** ${chartStats.points} hourly prices over 30 days`);
    L.push(`- **30d change (chart):** ${fmtPct(chartStats.change30d)}`);
    L.push(`- **30d max drawdown:** ${chartStats.maxDrawdown30d !== null ? chartStats.maxDrawdown30d.toFixed(1) + "%" : "n/a"}`);
    L.push(`- **Annualised volatility (rough, from hourly returns):** ${chartStats.volatility !== null ? chartStats.volatility.toFixed(0) + "%" : "n/a"}`);
  } else {
    L.push(`- No price history available (token unlisted or chart endpoint unavailable).`);
  }
  L.push(``);

  L.push(`## Liquidity & venues (CoinGecko tickers)`);
  if (tickers?.tickers?.length) {
    L.push(`- **Venues listed:** ${tickers.tickers.length} (${dexTickers.length} DEX, ${cexTickers.length} CEX)`);
    L.push(`- **24h volume by venue type:** DEX ${fmtUSD(dexVol)} · CEX ${fmtUSD(cexVol)}`);
    L.push(`- **Top venues:**`);
    for (const t of tickers.tickers.slice(0, 5)) {
      L.push(`  - ${t.market?.name || "?"} — ${t.base}/${t.target}, 24h volume ${fmtUSD(Number(t.converted_volume?.usd) || 0)}`);
    }
  } else {
    L.push(`- No trading venues listed on CoinGecko.`);
  }
  if (pools) {
    if (pools.available) {
      const top = pools.data[0];
      L.push(`- **Top DEX pool (CoinGecko Onchain, key-gated endpoint):** ${top?.attributes?.name || "n/a"}, liquidity ${fmtUSD(Number(top?.attributes?.reserve_in_usd) || 0)}`);
    } else {
      L.push(`- **DEX pool liquidity (CoinGecko Onchain):** not available — ${pools.reason}`);
    }
  }
  if (dex?.available) {
    L.push(`- **On-chain DEX liquidity (DexScreener, public):** ${fmtUSD(dex.totalLiquidity)} across ${dex.pairs.length} Solana pools · 24h DEX volume ${fmtUSD(dex.totalVol24)}`);
    L.push(`- **Top pools:**`);
    for (const p of dex.pairs.slice(0, 3)) {
      L.push(`  - ${p.dexId} \`${(p.pairAddress || "").slice(0, 8)}…\` — liquidity ${fmtUSD(Number(p.liquidity?.usd) || 0)}, 24h volume ${fmtUSD(Number(p.volume?.h24) || 0)}, price ${fmtPrice(Number(p.priceUsd) || null)}`);
    }
  } else if (dex) {
    L.push(`- **On-chain DEX liquidity:** ${dex.note}`);
  }
  L.push(``);

  L.push(`## Security (Solana mainnet RPC, on-chain)`);
  if (sol?.parsed) {
    L.push(`- **Mint authority:** ${sol.parsed.mintAuthorityRenounced ? "RENOUNCED ✅ (no new tokens can be minted)" : "LIVE ⚠️ (supply can still be inflated)"}`);
    L.push(`- **Freeze authority:** ${sol.parsed.freezeAuthorityRenounced ? "RENOUNCED ✅ (accounts cannot be frozen)" : "LIVE ⚠️ (holder accounts can be frozen)"}`);
    L.push(`- **On-chain supply:** ${fmtSupply(sol.supply?.uiAmount)} (${sol.supply?.uiAmountString || "n/a"} base units, ${sol.parsed.decimals} decimals)`);
    L.push(`- **Mint account owner:** ${sol.owner} (${sol.owner === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" ? "SPL Token program" : "Token-2022 program"})`);
  } else if (sol?.found === false) {
    L.push(`- No account exists at this address on Solana mainnet.`);
  } else {
    L.push(`- Account exists but is not an SPL token mint (owner: ${sol?.owner || "unknown"}).`);
  }
  L.push(``);

  L.push(`## Holder concentration (Solana mainnet RPC)`);
  if (holders?.available && holders.holders.length > 0) {
    const top10 = holders.holders.slice(0, 10).reduce((s, h) => s + (h.share || 0), 0);
    L.push(`- **Top-10 holders:** ${top10.toFixed(1)}% of supply · **Top-1:** ${(holders.holders[0]?.share ?? 0).toFixed(1)}% (${shortAddr(holders.holders[0]?.address)})`);
    L.push(`- **Largest accounts:**`);
    for (const h of holders.holders.slice(0, 5)) {
      L.push(`  - \`${h.address}\` — ${fmtSupply(h.uiAmount)} (${h.share !== null ? h.share.toFixed(2) + "%" : "n/a"})`);
    }
  } else {
    L.push(`- ${holders?.note || "Holder data not available."}`);
  }
  L.push(``);

  L.push(`## Comparables (CoinGecko markets)`);
  if (peers?.length) {
    L.push(`- **Category:** ${peerCategoryName || peerCategory || "n/a"} — top tokens by market cap:`);
    L.push(`| Token | Market cap | 24h change |`);
    L.push(`| --- | --- | --- |`);
    for (const p of peers) {
      const mark = p.id === cg?.id ? " ← this token" : "";
      L.push(`| ${p.name} (${p.symbol.toUpperCase()})${mark} | ${fmtUSD(p.market_cap)} | ${fmtPct(p.price_change_percentage_24h)} |`);
    }
    const peerMcaps = peers.map((p) => p.market_cap).filter(Boolean).sort((a, b) => a - b);
    const median = peerMcaps.length ? peerMcaps[Math.floor(peerMcaps.length / 2)] : null;
    if (md?.market_cap?.usd && median) {
      L.push(`- **This token's market cap vs peer median:** ${fmtUSD(md.market_cap.usd)} vs ${fmtUSD(median)} (${(md.market_cap.usd / median).toFixed(2)}x the median).`);
    }
  } else {
    L.push(`- No comparables available (token unlisted or no category).`);
  }
  L.push(``);

  L.push(`## Sources (every figure above traces to one of these)`);
  L.push(`- CoinGecko \`GET /coins/solana/contract/{mint}\` — identity, price, market cap, FDV, volume, changes, ATH/ATL, supply, categories. ${cg ? "Used." : "Token not listed (404)."}`);
  L.push(`- CoinGecko \`GET /coins/{id}/market_chart?days=30\` — 30d price history, drawdown, volatility. ${chart?.prices ? `Used (${chart.prices.length} points).` : "Not available."}`);
  L.push(`- CoinGecko \`GET /coins/{id}/tickers\` — venues and 24h volume by venue. ${tickers?.tickers ? "Used." : "Not available."}`);
  L.push(`- CoinGecko \`GET /coins/markets?category=${peerCategory || "…"}\` — peer comparables. ${peers?.length ? "Used." : "Not available."}`);
  L.push(`- DexScreener \`GET /latest/dex/tokens/{mint}\` — DEX pairs, pool liquidity, 24h DEX volume. ${dex?.available ? `Used (${dex.pairs.length} Solana pairs).` : "Not available."}`);
  L.push(`- Solana RPC \`getAccountInfo\` + \`getTokenSupply\` at ${rpcUrlLabel()} — mint/freeze authority, on-chain supply. ${sol?.parsed ? "Used." : "Not available."}`);
  L.push(`- Solana RPC \`getTokenLargestAccounts\` — holder concentration. ${holders?.available ? "Used." : "Not available (see note above)."}`);
  if (pools) L.push(`- CoinGecko Onchain \`GET /onchain/networks/solana/tokens/{mint}/pools\` — pool liquidity. ${pools.available ? "Used (API key provided)." : pools.reason}`);
  L.push(``);
  L.push(`Data by CoinGecko API. DEX pool data by DexScreener. On-chain data: Solana mainnet.`);
  L.push(``);
  L.push(`> Disclaimer: research output only, not financial advice. MintScope is read-only and paper-only — it never trades, signs transactions, or moves funds. Figures are snapshots at generation time and go stale fast; re-run before acting on them.`);
  L.push(``);
  return { markdown: L.join("\n"), score, verdict, flags, name, symbol };
}

function mcapRatio(md) {
  const vol = md?.total_volume?.usd;
  const mcap = md?.market_cap?.usd;
  if (!vol || !mcap) return "volume/market-cap n/a";
  return `volume is ${((vol / mcap) * 100).toFixed(1)}% of market cap`;
}

function rpcUrlLabel() {
  return process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
}
