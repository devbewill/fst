#!/usr/bin/env node
/**
 * Genera un file SavedVariables di prova dai JSON in dashboard/data/sessions,
 * per esercitare la pipeline senza il client di gioco.
 *
 * Aggiunge blocchi sintetici `skills` e `gathering` alla prima sessione: senza,
 * le tabelle professions/gathered del catalogo restano vuote e il test non
 * copre le feature.
 *
 * Uso: node scripts/make-fixture.js [out=/tmp/fst-fixture.lua]
 */
"use strict";

const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..");
const SRC = path.join(REPO_ROOT, "dashboard", "data", "sessions");
const OUT = path.resolve(process.argv[2] || "/tmp/fst-fixture.lua");

function key(k) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : "[" + JSON.stringify(k) + "]";
}

function ser(v, indent) {
  const pad = "  ".repeat(indent);
  const pad1 = "  ".repeat(indent + 1);
  if (v === null || v === undefined) return "nil";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "0";
  if (typeof v === "string") return JSON.stringify(String(v).replace(/[\u0000-\u001f\u007f]/g, " "));
  if (Array.isArray(v)) {
    if (v.length === 0) return "{}";
    return "{\n" + v.map((x) => pad1 + ser(x, indent + 1) + ",").join("\n") + "\n" + pad + "}";
  }
  const keys = Object.keys(v).filter((k) => v[k] !== null && v[k] !== undefined);
  if (keys.length === 0) return "{}";
  return (
    "{\n" +
    keys.map((k) => pad1 + key(k) + " = " + ser(v[k], indent + 1) + ",").join("\n") +
    "\n" + pad + "}"
  );
}

function main() {
  if (!fs.existsSync(SRC)) {
    console.error(`Nessuna cartella ${SRC}: serve almeno una sessione in dashboard/data/sessions.`);
    process.exit(1);
  }
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith(".json")).sort();
  if (files.length === 0) {
    console.error("dashboard/data/sessions è vuota: niente da convertire.");
    process.exit(1);
  }
  const sessions = files.map((f) => JSON.parse(fs.readFileSync(path.join(SRC, f), "utf8")));

  sessions[0].skills = {
    "skill:182": { name: "Herbalism", id: 182, rankStart: 190, rankEnd: 196, max: 225 },
    "skill:186": { name: "Mining", id: 186, rankStart: 140, rankEnd: 140, max: 150 },
    "skill:356": { name: "Fishing", id: 356, rankStart: 1, rankEnd: 12, max: 75 },
    "skill:129": { name: "First Aid", id: 129, rankStart: 150, rankEnd: 155, max: 225 },
  };
  sessions[0].gathering = {
    "item:2447": { itemID: 2447, itemName: "Peacebloom", quality: 1, classID: 7, subclassID: 9, count: 42, src: { object: 40, none: 2 }, zones: { Westfall: 30, "Redridge Mountains": 12 } },
    "item:2770": { itemID: 2770, itemName: "Copper Ore", quality: 1, classID: 7, subclassID: 7, count: 35, src: { object: 35 }, zones: { Westfall: 20, "Redridge Mountains": 15 } },
    "item:2589": { itemID: 2589, itemName: "Linen Cloth", quality: 1, classID: 7, subclassID: 5, count: 64, src: { creature: 64 }, zones: { Westfall: 64 } },
    "item:6291": { itemID: 6291, itemName: "Raw Brilliant Smallfish", quality: 1, classID: 7, subclassID: 8, count: 9, src: { none: 9 }, zones: { Westfall: 9 } },
  };

  const text = "ForeverSessionTrackerDB = " + ser({ version: 1, sessions }, 0) + "\n";
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text, "utf8");
  console.log(`fixture: ${OUT} (${sessions.length} sessioni, ${text.length} byte)`);
}

main();
