/** Ручные списки из папки data/: KOL-кошельки и токены из Discover (Axiom). */
import { readJson } from "./config.mjs";

export function loadKol() {
  const j = readJson("data/kol.json", {});
  const list = Array.isArray(j) ? j : Array.isArray(j?.wallets) ? j.wallets : [];
  const set = new Set();
  for (const it of list) {
    const addr = typeof it === "string" ? it : it?.address || it?.wallet;
    if (addr) set.add(String(addr).trim());
  }
  return set;
}

export function loadDiscover() {
  const j = readJson("data/discover.json", {});
  const list = Array.isArray(j) ? j : Array.isArray(j?.mints) ? j.mints : [];
  const set = new Set();
  for (const it of list) {
    const mint = typeof it === "string" ? it : it?.mint || it?.address;
    if (mint) set.add(String(mint).trim());
  }
  return set;
}
