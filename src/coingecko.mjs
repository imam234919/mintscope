// MintScope — CoinGecko client.
//
// DEFAULT: the public, keyless CoinGecko API (https://api.coingecko.com/api/v3).
// Verified 2026-12-05: these endpoints answer WITHOUT any key:
//   GET /coins/solana/contract/{mint}   — full coin data by Solana mint
//   GET /coins/{id}/market_chart       — price history
//   GET /coins/{id}/tickers            — exchanges, pairs, 24h volume
//   GET /coins/markets?category=...    — comparables
//   GET /simple/price                  — quick price
//   GET /coins/categories/list         — category ids
//
// NOT public: the /onchain/* family (token info, token_price, pools,
// top_holders) answers 401 "Requests without API key are not allowed"
// without a key. Those are used ONLY when COINGECKO_API_KEY is set, via the
// Pro base URL, and the memo says so. No key is ever committed; see
// .env.example. Nothing here invents data — a missing endpoint is reported
// as "not available", never filled in.

import { sleep } from "./util.mjs";

const PUBLIC_BASE = "https://api.coingecko.com/api/v3";
const PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const USER_AGENT = "MintScope/1.0 (Solana token due-diligence agent; hackathon)";

// Public API without a key is roughly 10-30 calls/min. Space calls out and
// back off on 429 instead of hammering the API.
const MIN_GAP_MS = 1200;
let lastCallAt = 0;

async function fetchJson(url, { apiKey = null, tries = 3 } = {}) {
  const headers = { Accept: "application/json", "User-Agent": USER_AGENT };
  if (apiKey) headers["x-cg-pro-api-key"] = apiKey;

  for (let attempt = 1; attempt <= tries; attempt++) {
    const gap = MIN_GAP_MS - (Date.now() - lastCallAt);
    if (gap > 0) await sleep(gap);
    lastCallAt = Date.now();
    let res;
    try {
      // Bound each attempt: a hung connection must not stall the agent.
      res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
    } catch (e) {
      if (attempt < tries) {
        await sleep(3000 * attempt);
        continue;
      }
      throw new Error(`CoinGecko fetch failed (${e.name}): ${url}`);
    }
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("retry-after") || 0);
      const wait = Math.max(retryAfter * 1000, 5000 * attempt);
      if (attempt < tries) {
        await sleep(wait);
        continue;
      }
      throw new Error(`CoinGecko rate-limited (429) after ${tries} tries: ${url}`);
    }
    if (res.status === 404) return { __notFound: true, status: 404 };
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`CoinGecko ${res.status} for ${url}: ${body.slice(0, 200)}`);
    }
    return res.json();
  }
  throw new Error(`CoinGecko fetch failed: ${url}`);
}

export function hasApiKey() {
  return Boolean(process.env.COINGECKO_API_KEY);
}

// --- Public (keyless) endpoints -------------------------------------------

// Full coin record for a Solana mint. Returns null when CoinGecko does not
// list the token (a real signal for long-tail tokens, not an error).
export async function getCoinByMint(mint) {
  const url = `${PUBLIC_BASE}/coins/solana/contract/${mint}`;
  const d = await fetchJson(url);
  if (d.__notFound) return null;
  return d;
}

export async function getMarketChart(coinId, days = 30) {
  const url = `${PUBLIC_BASE}/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${days}`;
  return fetchJson(url);
}

export async function getTickers(coinId, perPage = 25) {
  const url = `${PUBLIC_BASE}/coins/${encodeURIComponent(coinId)}/tickers?per_page=${perPage}&page=1`;
  return fetchJson(url);
}

export async function getCategoryMarkets(categoryId, perPage = 10) {
  const url =
    `${PUBLIC_BASE}/coins/markets?vs_currency=usd&category=${encodeURIComponent(categoryId)}` +
    `&order=market_cap_desc&per_page=${perPage}&page=1&price_change_percentage=24h`;
  return fetchJson(url);
}

export async function getSimplePrices(coinIds) {
  const url =
    `${PUBLIC_BASE}/simple/price?ids=${coinIds.map(encodeURIComponent).join(",")}` +
    `&vs_currencies=usd&include_24hr_change=true&include_market_cap=true`;
  return fetchJson(url);
}

// Category name -> id (the /coins/solana/contract response lists category
// NAMES like "Solana Meme"; the markets endpoint needs the ID like
// "solana-meme-coins"). Cached for the run.
let categoriesCache = null;
export async function getCategories() {
  if (!categoriesCache) categoriesCache = await fetchJson(`${PUBLIC_BASE}/coins/categories/list`);
  return categoriesCache;
}

export async function resolveCategoryId(name) {
  const list = await getCategories();
  const hit = list.find((c) => c.name.toLowerCase() === String(name).toLowerCase());
  return hit ? hit.category_id : null;
}

// --- Key-gated Onchain endpoints (only with COINGECKO_API_KEY) ------------
// Verified 2026-12-05: without a key these return 401. They are a bonus
// enrichment, never required. Callers must check `available` first.

export async function getOnchainToken(mint) {
  if (!hasApiKey()) {
    return { available: false, reason: "CoinGecko Onchain endpoints need an API key (401 without one); skipped." };
  }
  const url = `${PRO_BASE}/onchain/networks/solana/tokens/${mint}`;
  const d = await fetchJson(url, { apiKey: process.env.COINGECKO_API_KEY });
  if (d.__notFound) return { available: false, reason: "Token not found in CoinGecko Onchain data." };
  return { available: true, data: d.data };
}

export async function getOnchainPools(mint) {
  if (!hasApiKey()) {
    return { available: false, reason: "CoinGecko Onchain endpoints need an API key (401 without one); skipped." };
  }
  const url = `${PRO_BASE}/onchain/networks/solana/tokens/${mint}/pools?page=1`;
  const d = await fetchJson(url, { apiKey: process.env.COINGECKO_API_KEY });
  if (d.__notFound) return { available: false, reason: "No pools found in CoinGecko Onchain data." };
  return { available: true, data: d.data || [] };
}
