// MintScope — small formatting and timing helpers. No dependencies.
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function fmtUSD(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "n/a";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

export function fmtPrice(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "n/a";
  if (n === 0) return "$0";
  const abs = Math.abs(n);
  if (abs >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (abs >= 1) return `$${n.toFixed(4)}`;
  if (abs >= 0.01) return `$${n.toFixed(6)}`;
  if (abs >= 1e-6) return `$${Number(n.toPrecision(3))}`;
  return `$${n.toExponential(2)}`;
}

export function fmtPct(n, digits = 1) {
  if (n === null || n === undefined || Number.isNaN(n)) return "n/a";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}%`;
}

export function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "n/a";
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function fmtSupply(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "n/a";
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return fmtNum(n);
}

export function isoNow() {
  return new Date().toISOString();
}

export function shortAddr(a) {
  if (!a) return "n/a";
  return `${a.slice(0, 4)}…${a.slice(-4)}`;
}

// Base58 validation for a Solana address (32 bytes -> 32..44 chars).
export function isBase58Address(s) {
  return typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
}
