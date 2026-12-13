#!/usr/bin/env node
/**
 * Scrive dashboard/build.js con lo sha del commit corrente.
 *
 * Serve a rispondere alla domanda "sto guardando il deploy nuovo o una copia
 * vecchia in cache?": la dashboard mostra `build <sha>` accanto allo stato della
 * sorgente dati, quindi si confronta con `git rev-parse --short HEAD`.
 *
 * Da rilanciare prima di ogni commit che tocca la dashboard.
 * Uso: node scripts/stamp-build.js
 */
"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..");
const OUT = path.join(REPO_ROOT, "dashboard", "build.js");

function git(args) {
  return execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
}

function main() {
  let sha = "unknown";
  let dirty = false;

  // Su Vercel lo sha del deploy è nell'ambiente: è quello che conta, non il
  // commit locale.
  if (process.env.VERCEL_GIT_COMMIT_SHA) {
    sha = process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7);
  } else {
    try {
      sha = git(["rev-parse", "--short", "HEAD"]) || "unknown";
      // build.js non conta come modifica: altrimenti risulterebbe sempre sporco
      dirty = git(["status", "--porcelain"])
        .split("\n")
        .filter(Boolean)
        .some((line) => !line.includes("dashboard/build.js"));
    } catch (err) {
      console.warn(`[stamp] git non disponibile: ${err.message}`);
    }
  }

  const payload = { sha, date: new Date().toISOString(), dirty, env: process.env.VERCEL_ENV || "local" };
  fs.writeFileSync(OUT, "window.FST_BUILD = " + JSON.stringify(payload) + ";\n", "utf8");
  console.log(`build.js: ${sha} (${payload.env})${dirty ? " · working tree modificato" : ""}`);
}

main();
