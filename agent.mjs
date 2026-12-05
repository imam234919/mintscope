#!/usr/bin/env node
// MintScope — token due-diligence agent for Solana tokens.
//   node agent.mjs <mint-address>                 single-token memo
//   node agent.mjs --watchlist watchlist.json     memo for every token
//   node agent.mjs --watchlist watchlist.json --watch 60
//                                                 re-run every 60 minutes
//   node agent.mjs --help
//
// Read-only, paper-only: fetches CoinGecko public API data + Solana RPC
// data and writes a memo. It never trades, signs, or moves funds.
// Output: Markdown memo printed to stdout and saved under memos/.
// Needs no API key. Optional: COINGECKO_API_KEY (unlocks CoinGecko Onchain
// pool data), SOLANA_RPC_URL (dedicated RPC for reliable holder data).

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getCoinByMint, getMarketChart, getTickers, getCategoryMarkets, getOnchainPools, resolveCategoryId } from "./src/coingecko.mjs";
import { getPairsByToken } from "./src/dexscreener.mjs";
import { getMintInfo, getTokenSupply, getLargestAccounts } from "./src/solana.mjs";
import { buildMemo, chartStatsFromPrices } from "./src/memo.mjs";
import { isBase58Address, isoNow, sleep } from "./src/util.mjs";

const OUT_DIR = "memos";

function usage() {
  console.log(`MintScope — Solana token due-diligence agent (read-only, paper-only)
Usage:
  node agent.mjs <mint-address>              memo for one token
  node agent.mjs --watchlist <file.json>     memo for every token in the list
  node agent.mjs --watchlist <file.json> --watch <minutes>
                                             re-run the watchlist on a schedule
  node agent.mjs --help

Options:
  --out <dir>     memo output directory (default: memos)
  --json          also print the memo as JSON
  --quiet         only print the verdict line per token

No API key needed. Optional env: COINGECKO_API_KEY, SOLANA_RPC_URL.
Data by CoinGecko API. On-chain data: Solana mainnet RPC.`);
}

function parseArgs(argv) {
  const a = { mint: null, watchlist: null, watchMin: null, out: OUT_DIR, json: false, quiet: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--help" || t === "-h") a.help = true;
    else if (t === "--watchlist") a.watchlist = argv[++i];
    else if (t === "--watch") a.watchMin = Number(argv[++i]);
    else if (t === "--out") a.out = argv[++i];
    else if (t === "--json") a.json = true;
    else if (t === "--quiet") a.quiet = true;
    else if (t.startsWith("--")) throw new Error(`Unknown flag: ${t}`);
    else if (!a.mint) a.mint = t;
    else throw new Error(`Unexpected argument: ${t}`);
  }
  return a;
}

// The contract endpoint lists category NAMES ("Solana Meme"); the markets
// endpoint needs the ID ("solana-meme-coins"). Prefer the most specific
// Solana category. Returns { id, name } or null.
async function pickPeerCategory(cg) {
  const names = cg?.categories || [];
  const preferred = ["Solana Meme", "Solana Ecosystem"];
  const ordered = [...preferred.filter((p) => names.includes(p)), ...names.filter((n) => !preferred.includes(n))];
  for (const name of ordered) {
    const id = await resolveCategoryId(name).catch(() => null);
    if (id) return { id, name };
  }
  return null;
}

async function researchToken(mint, label) {
  // 1. CoinGecko public data (keyless). A 404 here means "unlisted" — the
  //    memo still runs on Solana RPC data alone.
  const cg = await getCoinByMint(mint);
  let chart = null;
  let chartStats = null;
  let tickers = null;
  let peers = [];
  let peerCategory = null;
  let peerCategoryName = null;
  if (cg) {
    const picked = await pickPeerCategory(cg).catch(() => null);
    peerCategory = picked?.id || null;
    peerCategoryName = picked?.name || null;
    try {
      chart = await getMarketChart(cg.id, 30);
      chartStats = chartStatsFromPrices(chart?.prices);
    } catch (e) {
      console.error(`  [warn] market_chart failed: ${e.message}`);
    }
    try {
      tickers = await getTickers(cg.id, 25);
    } catch (e) {
      console.error(`  [warn] tickers failed: ${e.message}`);
    }
    if (peerCategory) {
      try {
        peers = await getCategoryMarkets(peerCategory, 10);
      } catch (e) {
        console.error(`  [warn] comparables failed: ${e.message}`);
      }
    }
  }

  // 2. Solana RPC (keyless, read-only).
  const mintInfo = await getMintInfo(mint);
  const supply = mintInfo.isMint ? await getTokenSupply(mint) : null;
  const sol = { ...mintInfo, supply };
  const holders = mintInfo.isMint
    ? await getLargestAccounts(mint, supply?.uiAmount)
    : { available: false, holders: [], note: "No SPL mint at this address, so no holders to measure." };

  // 3. DexScreener (public, keyless) — real DEX pool liquidity, which
  //    CoinGecko's keyless endpoints do not expose.
  const dex = await getPairsByToken(mint);

  // 4. Optional CoinGecko Onchain enrichment (needs a key; the function
  //    itself returns { available:false } with a reason when there is none).
  const pools = await getOnchainPools(mint);

  return buildMemo({ mint, label, cg, chart, chartStats, tickers, peers, peerCategory, peerCategoryName, sol, holders, pools, dex });
}

async function runOne(mint, label, outDir, opts) {
  if (!isBase58Address(mint)) {
    console.error(`✖ Not a valid Solana mint address: ${mint}`);
    return { mint, label, ok: false, error: "invalid address" };
  }
  if (!opts.quiet) console.log(`\n━━━ ${label || mint} ━━━`);
  try {
    const memo = await researchToken(mint, label);
    const stamp = new Date().toISOString().slice(0, 10);
    const safeSymbol = memo.symbol.toLowerCase().replace(/[^a-z0-9]+/g, "") || "unknown";
    const file = join(outDir, `${safeSymbol}-${stamp}.md`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(file, memo.markdown + "\n");
    if (!opts.quiet) {
      console.log(memo.markdown);
      console.log(`\n[ saved → ${file} ]`);
    } else {
      console.log(`${memo.symbol}: ${memo.verdict} ${memo.score}/100 — ${memo.name} → ${file}`);
    }
    if (opts.json) console.log(JSON.stringify({ mint, name: memo.name, symbol: memo.symbol, verdict: memo.verdict, score: memo.score, flags: memo.flags }, null, 2));
    return { mint, label, ok: true, symbol: memo.symbol, name: memo.name, verdict: memo.verdict, score: memo.score, file };
  } catch (e) {
    console.error(`✖ Failed for ${mint}: ${e.message}`);
    return { mint, label, ok: false, error: e.message };
  }
}

function loadWatchlist(path) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const tokens = Array.isArray(raw) ? raw : raw.tokens;
  if (!Array.isArray(tokens) || tokens.length === 0) throw new Error(`Watchlist ${path} has no tokens.`);
  return tokens.map((t) => (typeof t === "string" ? { mint: t, label: null } : { mint: t.mint, label: t.label || null }));
}

async function runWatchlist(path, outDir, opts) {
  const tokens = loadWatchlist(path);
  console.log(`MintScope watchlist: ${tokens.length} tokens — ${isoNow()}`);
  console.log(`Data by CoinGecko API · on-chain data: Solana mainnet RPC · read-only, paper-only`);
  const results = [];
  for (const t of tokens) {
    results.push(await runOne(t.mint, t.label, outDir, opts));
  }
  const ok = results.filter((r) => r.ok);
  console.log(`\n━━━ Watchlist summary (${ok.length}/${results.length} ok) ━━━`);
  console.log(`| Token | Verdict | Score |`);
  console.log(`| --- | --- | --- |`);
  for (const r of results) {
    if (r.ok) console.log(`| ${r.name} (${r.symbol}) | ${r.verdict} | ${r.score}/100 |`);
    else console.log(`| ${r.label || r.mint} | FAILED | — |`);
  }
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return usage();
  if (args.watchMin !== null && (Number.isNaN(args.watchMin) || args.watchMin <= 0)) {
    throw new Error("--watch needs a positive number of minutes.");
  }
  if (!args.mint && !args.watchlist) {
    usage();
    process.exitCode = 1;
    return;
  }
  if (args.mint && args.watchlist) throw new Error("Give either a mint address or --watchlist, not both.");
  if (args.watchMin !== null && !args.watchlist) throw new Error("--watch needs --watchlist.");

  if (args.watchlist && args.watchMin !== null) {
    // Autonomous mode: run the watchlist on a schedule, forever.
    let cycle = 0;
    for (;;) {
      cycle++;
      console.log(`\n════════ MintScope watch cycle #${cycle} — ${isoNow()} ════════`);
      await runWatchlist(args.watchlist, args.out, { ...args, quiet: true });
      const next = new Date(Date.now() + args.watchMin * 60000).toISOString();
      console.log(`\nNext run in ${args.watchMin} min (at ${next}). Press Ctrl+C to stop.`);
      await sleep(args.watchMin * 60000);
    }
  } else if (args.watchlist) {
    await runWatchlist(args.watchlist, args.out, args);
  } else {
    await runOne(args.mint, null, args.out, args);
  }
}

main().catch((e) => {
  console.error(`MintScope error: ${e.message}`);
  process.exitCode = 1;
});
