#!/usr/bin/env node
/**
 * Prezzi all'asta per gli oggetti presenti nelle sessioni.
 *
 * Fonte: Umbral Market (https://umbralmarket.com/forever/developers) — API
 * pubblica senza chiave, che a sua volta legge le aste di Blizzard ~ogni ora.
 * Licenza d'uso: credit visibile "Data by Umbral Market" dove i prezzi compaiono
 * (sta nel footer della dashboard), massimo una richiesta all'ora per casa,
 * niente ripubblicazione come feed di prezzi proprio.
 *
 * Strategia: UNA chiamata per casa (history di tutti gli item, ultimo giorno
 * disponibile) e filtro locale sugli itemID che ci servono. Un item per volta
 * sarebbe 15 richieste e violerebbe la regola "una all'ora per casa".
 *
 * Uso:
 *   node scripts/fetch-prices.js                 # casa dedotta dal personaggio
 *   node scripts/fetch-prices.js --set A         # ruleset PvP
 *   node scripts/fetch-prices.js --house 117     # forzare una casa
 *   node scripts/fetch-prices.js --dry-run
 */
"use strict";

const fs = require("fs");
const path = require("path");

const API = "https://umbralmarket.com/api/forever/v1";
const UA = "hermes-fst-dashboard/0.1 (+https://fst-ashen.vercel.app)";
const REGION = "eu";

// Le case d'asta di WoW Forever: 110-112 PvP, 113-115 PvE(Normal), 116-118 neutrale.
const HOUSES = {
  A: { alliance: 110, horde: 113, neutral: 116 }, // PvP
  B: { alliance: 111, horde: 114, neutral: 117 }, // PvE / Normal
};

const DATA_DIR = path.join(__dirname, "..", "dashboard", "data");
const OUT = path.join(DATA_DIR, "prices.json");

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith("--") ? v : true;
}

function collectItemIDs() {
  const ids = new Set();
  const sessionsDir = path.join(DATA_DIR, "sessions");
  if (!fs.existsSync(sessionsDir)) return ids;
  for (const file of fs.readdirSync(sessionsDir).filter((f) => f.endsWith(".json"))) {
    const s = JSON.parse(fs.readFileSync(path.join(sessionsDir, file), "utf8"));
    for (const g of s.gathering || []) {
      if (g.itemID) ids.add(Number(g.itemID));
    }
    const zones = s.zones && typeof s.zones === "object" ? Object.values(s.zones) : [];
    for (const z of zones) {
      const mobs = z && z.mobs ? (Array.isArray(z.mobs) ? z.mobs : Object.values(z.mobs)) : [];
      for (const m of mobs) {
        const drops = m && m.drops ? (Array.isArray(m.drops) ? m.drops : Object.values(m.drops)) : [];
        for (const d of drops) if (d.itemID) ids.add(Number(d.itemID));
      }
    }
  }
  return ids;
}

function newestFaction() {
  const dir = path.join(DATA_DIR, "sessions");
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  let best = null;
  for (const f of files) {
    const s = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    if (s.character && s.character.faction) {
      if (!best || (s.startTime || 0) > best.startTime) {
        best = { faction: String(s.character.faction).toLowerCase(), startTime: s.startTime || 0 };
      }
    }
  }
  return best ? best.faction : null;
}

async function main() {
  const dryRun = Boolean(arg("dry-run", false));
  const set = String(arg("set", "B")).toUpperCase();
  const factionOverride = arg("faction", null);
  const houseOverride = arg("house", null);

  if (!HOUSES[set]) throw new Error(`--set deve essere A o B, ricevuto ${set}`);

  // "Guarda dove sta il personaggio": la fazione dell'ultima sessione decide
  // la casa; la neutrale non ci interessa (il personaggio non ci vende).
  const faction = String(factionOverride || newestFaction() || "alliance").toLowerCase();
  const houses = HOUSES[set];
  const house = Number(houseOverride) || houses[faction] || houses.alliance;

  const wanted = collectItemIDs();
  console.log(`[FST Prices] casa ${house} (${set} · ${faction}) · ${wanted.size} oggetti da prezzare`);

  if (dryRun) {
    console.log("[FST Prices] dry-run: nessuna chiamata");
    return;
  }

  const url = `${API}/history?region=${REGION}&house=${house}&res=1d`;
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!res.ok) throw new Error(`history ${res.status} ${res.statusText}`);
  const payload = await res.json();

  const fields = payload.fields || [];     // ts, minp, mkt, med, qty
  const iMin = fields.indexOf("minp");
  const iMkt = fields.indexOf("mkt");
  const iMed = fields.indexOf("med");
  const iQty = fields.indexOf("qty");

  const items = {};
  let found = 0;
  for (const id of wanted) {
    const points = payload.items && payload.items[String(id)];
    if (!Array.isArray(points)) continue;
    let chosen = null;
    for (let i = points.length - 1; i >= 0; i -= 1) {
      const p = points[i];
      if (p && p[iMkt] != null) { chosen = p; break; }
    }
    if (!chosen) continue;
    items[id] = {
      minp: chosen[iMin],
      mkt: chosen[iMkt],
      med: chosen[iMed],
      qty: chosen[iQty],
    };
    found += 1;
  }

  const out = {
    source: "umbralmarket",
    credit: "Data by Umbral Market",
    home: payload.home || "https://umbralmarket.com/forever",
    region: payload.region || REGION,
    set,
    faction,
    house,
    res: "1d",
    ts: payload.ts || null,
    fetchedAt: new Date().toISOString(),
    attribution: payload.attribution || null,
    terms: payload.terms || null,
    items,
  };

  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n", "utf8");
  console.log(`[FST Prices] ${found}/${wanted.size} prezzi scritti in ${path.relative(process.cwd(), OUT)}`);
}

main().catch((err) => {
  console.error("[FST Prices] errore:", err.message);
  process.exit(1);
});
