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
  // Un flag che vuole un valore e non lo ha non deve diventare `true`
  // (`Number(true)` = 1: si interrogherebbe la casa 1).
  if (!v || v.startsWith("--")) return null;
  return v;
}

function flag(name) {
  return process.argv.includes("--" + name);
}

function collectItemIDs() {
  const ids = new Set();
  const sessionsDir = path.join(DATA_DIR, "sessions");
  if (!fs.existsSync(sessionsDir)) return ids;
  for (const file of fs.readdirSync(sessionsDir).filter((f) => f.endsWith(".json"))) {
    let s;
    try {
      s = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "sessions", file), "utf8"));
    } catch (err) {
      console.warn(`[FST Prices] salto ${file}: JSON non valido`);
      continue;
    }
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
  const dryRun = flag("dry-run");
  const force = flag("force");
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

  // Licenza Umbral: al massimo una richiesta all'ora per casa. Se il file e'
  // fresco si salta, a meno che non si chieda esplicitamente --force.
  if (!force && fs.existsSync(OUT)) {
    try {
      const prev = JSON.parse(fs.readFileSync(OUT, "utf8"));
      const age = Date.now() - new Date(prev.fetchedAt || 0).getTime();
      if (prev.house === house && age >= 0 && age < 60 * 60 * 1000) {
        console.log(`[FST Prices] aggiornato ${Math.round(age / 60000)} minuti fa: salto (usa --force per forzare)`);
        return;
      }
    } catch (err) {
      // file illeggibile: si scarica di nuovo
    }
  }

  const url = `${API}/history?region=${REGION}&house=${house}&res=1d`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`history ${res.status} ${res.statusText}`);
  const payload = await res.json();

  const fields = payload.fields || [];     // ts, minp, mkt, med, qty
  if (fields.indexOf("mkt") === -1 || !payload.items) {
    throw new Error("schema dell'API inatteso (manca 'mkt' o 'items'): prezzi esistenti non toccati");
  }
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
    const iTs = points.indexOf(chosen);
    const history = points.slice(0, iTs).map((p, index) => ({
      day: payload.days?.[index], price: p?.[iMkt],
    })).filter(p => p.price > 0 && p.day && payload.days[iTs] - p.day <= 7 * 86400);
    items[id] = {
      samples: history.length,
      priorMean: history.length ? Math.round(history.reduce((sum, p) => sum + p.price, 0) / history.length) : null,
      minp: chosen[iMin],
      mkt: chosen[iMkt],
      med: chosen[iMed],
      qty: chosen[iQty],
      // giorno del punto usato: un oggetto senza aste da giorni non deve
      // sembrare fresco quanto lo scan globale
      day: Array.isArray(payload.days) && payload.days[iTs] ? payload.days[iTs] : null,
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

  if (found === 0) {
    throw new Error("nessun prezzo trovato: file esistente lasciato com'era");
  }

  const tmp = OUT + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, OUT);
  console.log(`[FST Prices] ${found}/${wanted.size} prezzi scritti in ${path.relative(process.cwd(), OUT)}`);
}

main().catch((err) => {
  console.error("[FST Prices] errore:", err.message);
  process.exit(1);
});
