#!/usr/bin/env node
/**
 * Controllo di sintassi Lua 5.1 per i file dell'addon.
 * Sull'host non c'è un interprete Lua: si usa `luaparse` (grammatica 5.1).
 *
 * `luaparse` non è una dipendenza del progetto (che resta a zero dipendenze):
 * viene cercato in node_modules locale, poi in LUAPARSE_PATH, poi
 * nell'installazione usata per i test (~/.hermes/cache/scratch/luacheck).
 *
 * Uso: node scripts/check-lua-syntax.js [file.lua ...]
 *      (senza argomenti: i tre file in ForeverSessionTracker/)
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_FILES = ["Core.lua", "Tracker.lua", "Overlay.lua"].map((f) =>
  path.join(REPO_ROOT, "ForeverSessionTracker", f)
);

function loadLuaparse() {
  const candidates = [
    "luaparse",
    process.env.LUAPARSE_PATH,
    path.join(os.homedir(), ".hermes", "cache", "scratch", "luacheck", "node_modules", "luaparse"),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      return require(c);
    } catch (_) {
      /* prova la successiva */
    }
  }
  return null;
}

function main() {
  const luaparse = loadLuaparse();
  if (!luaparse) {
    console.error("luaparse non trovato. Installa con:");
    console.error("  mkdir -p ~/.hermes/cache/scratch/luacheck && cd $_ && npm i luaparse");
    console.error("oppure passa LUAPARSE_PATH=<cartella del pacchetto>.");
    process.exit(2);
  }

  const files = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_FILES;
  let bad = 0;
  for (const file of files) {
    let src;
    try {
      src = fs.readFileSync(file, "utf8");
    } catch (err) {
      console.log(`FAIL ${file}: ${err.message}`);
      bad++;
      continue;
    }
    try {
      luaparse.parse(src, { luaVersion: "5.1", comments: false });
      console.log(`OK   ${path.basename(file)} (${src.split("\n").length} righe)`);
    } catch (err) {
      bad++;
      console.log(`FAIL ${path.basename(file)}: ${err.message}`);
      const m = /line (\d+)/.exec(err.message || "");
      if (m) {
        const lines = src.split("\n");
        const n = Number(m[1]);
        for (let i = Math.max(0, n - 3); i < Math.min(lines.length, n + 2); i++) {
          console.log(`${i + 1 === n ? ">> " : "   "}${i + 1}: ${lines[i]}`);
        }
      }
    }
  }
  process.exit(bad ? 1 : 0);
}

main();
