// MintScope — Solana RPC client (public mainnet RPC, no key, no signing).
//
// Reads ONLY: mint account data (mint/freeze authority), token supply and
// the largest token accounts (holder concentration). Never sends a
// transaction, never signs anything, never moves funds. This is the
// "Solana integration" leg: every security claim in a memo comes from
// on-chain data, not from a third-party API.
//
// Endpoint: SOLANA_RPC_URL env var, default https://api.mainnet-beta.solana.com.
// The public RPC rate-limits getTokenLargestAccounts (429); we retry with
// backoff and, if it still fails, report holder data as "not available"
// instead of inventing it.

import { sleep } from "./util.mjs";

export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export function rpcUrl() {
  return process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
}

async function rpcCall(method, params, { tries = 4 } = {}) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    let res;
    let body = {};
    try {
      // Bound each attempt: a hung connection must not stall the agent.
      res = await fetch(rpcUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: attempt, method, params }),
        signal: AbortSignal.timeout(30000),
      });
      body = await res.json().catch(() => ({}));
    } catch (e) {
      // Network-level failure (fetch threw) — back off and retry.
      if (attempt < tries) {
        await sleep(4000 * attempt);
        continue;
      }
      throw new Error(`Solana RPC ${method} network failure after ${tries} tries: ${e.message}`);
    }
    if (body.error) {
      // Public RPC rate-limits some calls (429). Back off and retry.
      if (body.error.code === 429 && attempt < tries) {
        await sleep(5000 * attempt);
        continue;
      }
      throw new Error(`Solana RPC ${method} error ${body.error.code}: ${body.error.message}`);
    }
    if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status} for ${method}`);
    return body.result;
  }
  throw new Error(`Solana RPC ${method} failed after ${tries} tries`);
}

// Parse an SPL Mint account (82 bytes):
//   mintAuthorityOption u32 | mintAuthority pubkey 32B | supply u64
//   decimals u8 | isInitialized u8 | freezeAuthorityOption u32
//   freezeAuthority pubkey 32B
// An option of 0 means the authority is renounced (None). The 32 authority
// bytes are only meaningful when the option is 1.
export function parseMintAccount(base64Data) {
  const raw = Buffer.from(base64Data, "base64");
  if (raw.length < 82) {
    throw new Error(`Mint account is ${raw.length} bytes, expected >= 82`);
  }
  const mintOpt = raw.readUInt32LE(0);
  const supplyRaw = raw.readBigUInt64LE(36);
  const decimals = raw[44];
  const initialized = raw[45] === 1;
  const freezeOpt = raw.readUInt32LE(46);
  return {
    mintAuthority: mintOpt === 1 ? raw.subarray(4, 36).toString("hex") : null,
    mintAuthorityRenounced: mintOpt === 0,
    freezeAuthority: freezeOpt === 1 ? raw.subarray(50, 82).toString("hex") : null,
    freezeAuthorityRenounced: freezeOpt === 0,
    supplyRaw: supplyRaw.toString(),
    decimals,
    initialized,
  };
}

// Base58-encode a 32-byte buffer (needed to show authority addresses).
// The mint account only stores raw bytes; we render them as hex in the memo
// and only decode to base58 when needed for display.
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Encode(buf) {
  let num = 0n;
  for (const b of buf) num = (num << 8n) | BigInt(b);
  let out = "";
  while (num > 0n) {
    out = B58[Number(num % 58n)] + out;
    num /= 58n;
  }
  for (const b of buf) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}

// Returns { found, isMint, owner, parsed } — found=false when the address
// holds no account; isMint=false when the account is not an SPL mint.
export async function getMintInfo(mint) {
  const res = await rpcCall("getAccountInfo", [mint, { encoding: "base64" }]);
  if (!res || !res.value) return { found: false, isMint: false, owner: null, parsed: null };
  const owner = res.value.owner;
  const isMint =
    (owner === TOKEN_PROGRAM_ID || owner === TOKEN_2022_PROGRAM_ID) &&
    res.value.space === 82;
  if (!isMint) return { found: true, isMint: false, owner, parsed: null };
  const parsed = parseMintAccount(res.value.data[0]);
  return { found: true, isMint: true, owner, parsed };
}

export async function getTokenSupply(mint) {
  const res = await rpcCall("getTokenSupply", [mint]);
  return res?.value || null; // { amount, decimals, uiAmount, uiAmountString }
}

// Largest token accounts. Returns { available, holders, note }.
// holders: [{ address, uiAmount, share }] with share vs total supply.
// On 429 after retries, available=false and the memo says so.
export async function getLargestAccounts(mint, supplyUiAmount) {
  try {
    const res = await rpcCall("getTokenLargestAccounts", [mint]);
    const value = res?.value || [];
    const holders = value.map((h) => ({
      address: h.address,
      uiAmount: Number(h.uiAmount),
      share:
        supplyUiAmount && supplyUiAmount > 0
          ? (Number(h.uiAmount) / supplyUiAmount) * 100
          : null,
    }));
    return { available: true, holders, note: null };
  } catch (e) {
    return {
      available: false,
      holders: [],
      note: `Holder data not available from the public Solana RPC (${e.message}). ` +
        `Set SOLANA_RPC_URL to a dedicated endpoint for reliable holder data.`,
    };
  }
}
