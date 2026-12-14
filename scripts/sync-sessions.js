#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "dashboard", "data");
const DEFAULT_WOW_DIR = "/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_";
const CONFIG_PATH = path.join(__dirname, "sync.config.json");

const LuaParser = require(path.join(REPO_ROOT, "dashboard", "lua_parser.js"));
const DataModel = require(path.join(REPO_ROOT, "dashboard", "data_model.js"));

function parseArgs(argv) {
  const args = {
    inputs: [],
    outDir: DEFAULT_OUT_DIR,
    includeLive: false,
    commit: false,
    push: false,
    dryRun: false,
    quiet: false,
    waitMs: 1200,
    keepSource: false,
  };

  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--input" || a === "-i") {
      if (argv[i + 1]) args.inputs.push(argv[++i]);
    } else if (a === "--out" || a === "-o") {
      if (argv[i + 1]) args.outDir = path.resolve(argv[++i]);
    } else if (a === "--wait" || a === "-w") {
      if (argv[i + 1]) args.waitMs = Math.max(0, Number(argv[++i]) || 0);
    } else if (a === "--no-wait") {
      args.waitMs = 0;
    } else if (a === "--keep-source") {
      args.keepSource = true;
    } else if (a === "--include-live") {
      args.includeLive = true;
    } else if (a === "--commit") {
      args.commit = true;
    } else if (a === "--push") {
      args.commit = true;
      args.push = true;
    } else if (a === "--dry-run") {
      args.dryRun = true;
    } else if (a === "--quiet" || a === "-q") {
      args.quiet = true;
    } else if (a === "--help" || a === "-h") {
      printUsage();
      process.exit(0);
    }
  }
  return args;
}

function printUsage() {
  console.log(`Usage: node scripts/sync-sessions.js [options]

Options:
  -i, --input <path>   Path to ForeverSessionTracker.lua (repeatable)
  -o, --out <dir>      Output data directory (default: dashboard/data)
  -w, --wait <ms>      Attesa di quiete sul file prima di leggerlo (default: 1200)
  --no-wait            Legge subito, senza attendere che WoW finisca di scrivere
  --keep-source        Dopo il push NON svuota il file sorgente (default: lo svuota)
  --include-live       Include activeSession from /reload snapshots
  --commit             Git commit changes in dashboard/data/
  --push               Git commit + push to remote (triggers Vercel deploy)
  --dry-run            Parse and model without writing files or committing
  -q, --quiet          Minimal output
  -h, --help           Show this help
`);
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  } catch (err) {
    console.warn("[FST Sync] Warning: failed to read sync.config.json:", err.message);
    return {};
  }
}

function discoverSavedVariablesFiles(cliInputs, config) {
  const candidates = [];

  if (cliInputs.length > 0) {
    for (const p of cliInputs) {
      candidates.push(path.resolve(p));
    }
  } else if (process.env.FST_SAVED_VARS) {
    for (const p of process.env.FST_SAVED_VARS.split(path.delimiter)) {
      if (p.trim()) candidates.push(path.resolve(p.trim()));
    }
  } else if (Array.isArray(config.savedVariablesPaths) && config.savedVariablesPaths.length > 0) {
    for (const p of config.savedVariablesPaths) {
      candidates.push(path.resolve(p));
    }
  } else {
    const wowDir = config.wowDir || process.env.WOW_FOREVER_DIR || DEFAULT_WOW_DIR;
    const accountRoot = path.join(wowDir, "WTF", "Account");
    if (fs.existsSync(accountRoot)) {
      const entries = fs.readdirSync(accountRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const luaFile = path.join(accountRoot, entry.name, "SavedVariables", "ForeverSessionTracker.lua");
        if (fs.existsSync(luaFile)) {
          candidates.push(luaFile);
        }
      }
    }
  }

  return Array.from(new Set(candidates)).filter((p) => fs.existsSync(p));
}

function loadExistingSessions(sessionsDir) {
  const map = new Map();
  if (!fs.existsSync(sessionsDir)) return map;

  const files = fs.readdirSync(sessionsDir).filter((f) => f.endsWith(".json"));
  for (const file of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(sessionsDir, file), "utf8"));
      const norm = DataModel.normalizeSession(raw, Boolean(raw.isLive));
      if (norm && norm.id) {
        map.set(norm.id, norm);
      }
    } catch (err) {
      console.warn(`[FST Sync] Warning: skipping corrupt session file ${file}: ${err.message}`);
    }
  }
  return map;
}

function formatDurationShort(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatMoneyShort(copper) {
  const val = Math.round(Number(copper) || 0);
  const sign = val >= 0 ? "+" : "-";
  const abs = Math.abs(val);
  const g = Math.floor(abs / 10000);
  const s = Math.floor((abs % 10000) / 100);
  if (g > 0) return `${sign}${g}g ${s}s`;
  return `${sign}${s}s`;
}

function computeContentHash(sessions, catalog) {
  const payload = JSON.stringify({ sessions, catalog });
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

function loadIconCache(outDir) {
  const cachePath = path.join(outDir, "icon-cache.json");
  if (!fs.existsSync(cachePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

async function fetchWowheadIconName(itemID) {
  if (typeof fetch !== "function") return null;
  const envs = [4, 1]; // 4 = Classic Era/Forever, 1 = Retail fallback
  for (const env of envs) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(`https://nether.wowhead.com/tooltip/item/${itemID}?dataEnv=${env}&locale=0`, {
        signal: controller.signal,
        headers: { "User-Agent": "ForeverSessionTracker/1.1" },
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      if (data && typeof data.icon === "string" && data.icon.trim() !== "") {
        return data.icon.trim().toLowerCase();
      }
    } catch (_) {
      // Offline or timeout — try next or skip gracefully
    }
  }
  return null;
}

async function resolveMissingIcons(sessions, outDir, quiet) {
  const iconCache = loadIconCache(outDir);
  const missingIds = new Set();

  for (const s of sessions) {
    for (const zName of s.zonesOrder || []) {
      const z = s.zones[zName];
      if (!z) continue;
      for (const m of z.mobs || []) {
        for (const d of m.drops || []) {
          if (d.itemID && !iconCache[String(d.itemID)]) {
            missingIds.add(String(d.itemID));
          }
        }
      }
    }
  }

  let fetchedCount = 0;
  if (missingIds.size > 0) {
    if (!quiet) console.log(`[FST Sync] Resolving ${missingIds.size} item icon(s) from Wowhead...`);
    const ids = Array.from(missingIds);
    const CONCURRENCY = 6;
    for (let i = 0; i < ids.length; i += CONCURRENCY) {
      const batch = ids.slice(i, i + CONCURRENCY);
      const results = await Promise.all(batch.map(async (id) => ({ id, icon: await fetchWowheadIconName(id) })));
      for (const r of results) {
        if (r.icon) {
          iconCache[r.id] = r.icon;
          fetchedCount++;
        }
      }
    }
  }

  // Inject cached icons into every drop across all sessions
  for (const s of sessions) {
    for (const zName of s.zonesOrder || []) {
      const z = s.zones[zName];
      if (!z) continue;
      for (const m of z.mobs || []) {
        for (const d of m.drops || []) {
          if (d.itemID && iconCache[String(d.itemID)]) {
            d.icon = iconCache[String(d.itemID)];
          }
        }
      }
    }
  }

  return { iconCache, fetchedCount };
}

function writeJsonIfChanged(filePath, data) {
  const content = JSON.stringify(data, null, 2) + "\n";
  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath, "utf8");
    if (existing === content) return false;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
  return true;
}

function runGit(gitArgs) {
  return execFileSync("git", gitArgs, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

// --- Riscrittura del file sorgente dopo un push riuscito ---------------------
// In gioco si tiene solo la sessione corrente: lo storico vive su git. Ma chi
// può svuotare il file è solo chi sa che il push è andato a buon fine — cioè
// questo script. Se il push fallisce il file resta intatto e la sessione si
// recupera al giro successivo.

function isLuaIdentifier(k) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(k);
}

function luaString(s) {
  const cleaned = String(s).replace(/[\u0000-\u001f\u007f]/g, " ");
  return JSON.stringify(cleaned);
}

function luaSerialize(value, indent = 0) {
  const pad = "  ".repeat(indent);
  const pad1 = "  ".repeat(indent + 1);
  if (value === null || value === undefined) return "nil";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "0";
  if (typeof value === "string") return luaString(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "{}";
    return (
      "{\n" +
      value.map((v) => pad1 + luaSerialize(v, indent + 1) + ",").join("\n") +
      "\n" +
      pad +
      "}"
    );
  }
  const keys = Object.keys(value).filter((k) => value[k] !== null && value[k] !== undefined);
  if (keys.length === 0) return "{}";
  const entries = keys.map((k) => {
    const key = isLuaIdentifier(k) ? k : "[" + luaString(k) + "]";
    return pad1 + key + " = " + luaSerialize(value[k], indent + 1) + ",";
  });
  return "{\n" + entries.join("\n") + "\n" + pad + "}";
}

function clearSourceSessions(file, db, quiet) {
  const kept = { version: typeof db.version === "number" ? db.version : 1, sessions: [] };
  // Una sessione ancora in corso (sync da /reload) non va cancellata.
  if (db.activeSession && typeof db.activeSession === "object") kept.activeSession = db.activeSession;
  // Le sessioni scartate per cap sono un dato perso davvero: non va azzerato di nascosto.
  if (typeof db.droppedSessions === "number" && db.droppedSessions > 0) kept.droppedSessions = db.droppedSessions;

  const text = "ForeverSessionTrackerDB = " + luaSerialize(kept, 0) + "\n";
  const backup = file + ".fst-bak";
  try {
    fs.copyFileSync(file, backup);
  } catch (err) {
    console.warn(`[FST Sync] Backup non riuscito (${backup}): ${err.message}`);
  }
  const tmp = file + ".fst-tmp";
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
  if (!quiet) console.log(`[FST Sync] Sorgente svuotata dopo il push riuscito: ${file} (backup in ${path.basename(backup)})`);
}

function commitAndPush(outDir, newSessions, updatedSessions, shouldPush, quiet) {
  try {
    runGit(["rev-parse", "--is-inside-work-tree"]);
  } catch (_) {
    console.warn("[FST Sync] Not inside a git repository yet; skipping git commit/push.");
    return { committed: false, pushed: false };
  }

  const relOut = path.relative(REPO_ROOT, outDir) || "dashboard/data";
  const status = runGit(["status", "--porcelain", "--", relOut]);
  if (!status) {
    if (!quiet) console.log("[FST Sync] No git changes in " + relOut);
    return { committed: false, pushed: false };
  }

  runGit(["add", "--", relOut]);

  let msg;
  if (newSessions.length === 1) {
    const s = newSessions[0];
    msg = `data(sessions): add ${s.character.name} (${formatDurationShort(s.duration)}, ${formatMoneyShort(s.goldDelta)})`;
  } else if (newSessions.length > 1) {
    msg = `data(sessions): add ${newSessions.length} new sessions`;
  } else if (updatedSessions.length > 0) {
    msg = `data(sessions): update ${updatedSessions.length} session(s)`;
  } else {
    msg = "data(sessions): rebuild modeled catalog";
  }

  runGit(["commit", "-m", msg]);
  if (!quiet) console.log(`[FST Sync] Git commit created: ${msg}`);

  let pushed = false;
  let pushError = null;
  if (shouldPush) {
    const remotes = runGit(["remote"]);
    if (!remotes) {
      console.warn("[FST Sync] No git remote configured; commit created locally without pushing.");
    } else {
      try {
        runGit(["push"]);
        pushed = true;
        if (!quiet) console.log("[FST Sync] Pushed to git remote (Vercel deployment triggered).");
      } catch (err) {
        const detail = String((err && (err.stderr || err.message)) || "push failed")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)[0] || "push failed";
        pushError = detail;
        console.warn(`[FST Sync] Push NON riuscito: ${detail}`);
        console.warn("[FST Sync] Il commit resta locale; il file sorgente NON viene svuotato e la sessione sarà ripresa al prossimo giro.");
      }
    }
  }

  return { committed: true, pushed, pushError };
}

// ---------------------------------------------------------------------------
// Lettura robusta delle SavedVariables
// ---------------------------------------------------------------------------
// WoW riscrive il file per intero al logout e il watcher scatta appena il file
// cambia: leggendo a metà scrittura il parser vede una tabella troncata e la
// sessione va persa. Qui si aspetta che dimensione e mtime restino fermi per
// `quietMs`, si riprova, e si valida la chiusura della tabella prima di fidarsi.

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readStableText(file, { quietMs = 1200, timeoutMs = 15000 } = {}) {
  if (quietMs <= 0) return fs.readFileSync(file, "utf8");
  const deadline = Date.now() + timeoutMs;
  let prev = null;
  for (;;) {
    const stat = fs.statSync(file);
    const sig = `${stat.size}:${stat.mtimeMs}`;
    if (sig === prev) return fs.readFileSync(file, "utf8");
    prev = sig;
    if (Date.now() > deadline) return fs.readFileSync(file, "utf8");
    await sleep(quietMs);
  }
}

async function parseSavedVariablesFile(file, { attempts = 3, quietMs = 1200, quiet = false } = {}) {
  let lastErr = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const text = await readStableText(file, { quietMs });
    const trimmed = text.trim();
    if (!trimmed) {
      lastErr = new Error("file vuoto");
    } else if (!trimmed.endsWith("}")) {
      lastErr = new Error("file incompleto (manca la chiusura della tabella): scrittura in corso");
    } else {
      try {
        const parsed = LuaParser.parseSavedVariables(text);
        const db = parsed && parsed.ForeverSessionTrackerDB;
        if (!db || typeof db !== "object") lastErr = new Error("ForeverSessionTrackerDB non trovato");
        else return { db, text };
      } catch (err) {
        lastErr = err;
      }
    }
    if (!quiet) console.warn(`[FST Sync] ${file}: ${lastErr.message} (tentativo ${attempt}/${attempts})`);
    if (attempt < attempts) await sleep(700 * attempt);
  }
  throw lastErr || new Error("parse fallito");
}

async function main() {
  const args = parseArgs(process.argv);
  const config = loadConfig();
  const includeLive = args.includeLive || Boolean(config.includeLive);

  const luaFiles = discoverSavedVariablesFiles(args.inputs, config);
  if (luaFiles.length === 0) {
    console.error("[FST Sync] No ForeverSessionTracker.lua file found.");
    console.error("  Pass --input <path> or run scripts/install-automation.sh to configure sync.config.json.");
    process.exit(1);
  }

  const sessionsDir = path.join(args.outDir, "sessions");
  const manifestPath = path.join(args.outDir, "manifest.json");
  const catalogPath = path.join(args.outDir, "catalog.json");

  const sessionMap = loadExistingSessions(sessionsDir);
  const newSessions = [];
  const updatedSessions = [];

  let parsedFiles = 0;
  const sourceFiles = new Map();  // file -> { db, rawCount, normCount }

  for (const luaFile of luaFiles) {
    if (!args.quiet) console.log(`[FST Sync] Reading ${luaFile}`);
    let db, text;
    try {
      ({ db, text } = await parseSavedVariablesFile(luaFile, { quietMs: args.waitMs, quiet: args.quiet }));
      parsedFiles++;
    } catch (err) {
      console.warn(`[FST Sync] Skipping ${luaFile}: ${err.message} (si riproverà al prossimo evento)`);
      continue;
    }

    const incoming = [];
    const rawSessions = DataModel.asArray(db.sessions);
    for (const rawSession of rawSessions) {
      const norm = DataModel.normalizeSession(rawSession, false);
      if (norm) incoming.push(norm);
    }
    sourceFiles.set(luaFile, { db, text, rawCount: rawSessions.length, normCount: incoming.length });

    if (includeLive && db.activeSession && typeof db.activeSession === "object") {
      const liveNorm = DataModel.normalizeSession(db.activeSession, true);
      if (liveNorm) incoming.push(liveNorm);
    }

    for (const s of incoming) {
      const existing = sessionMap.get(s.id);
      if (!existing) {
        sessionMap.set(s.id, s);
        newSessions.push(s);
      } else {
        // Update only if newly finalized or strictly newer data
        const prevJson = JSON.stringify(existing);
        const nextJson = JSON.stringify(s);
        const shouldReplace =
          (existing.isLive && !s.isLive) ||
          ((s.lastUpdateTime || 0) > (existing.lastUpdateTime || 0) && prevJson !== nextJson);
        if (shouldReplace) {
          sessionMap.set(s.id, s);
          updatedSessions.push(s);
        }
      }
    }
  }

  if (parsedFiles === 0) {
    console.error("[FST Sync] Nessun file SavedVariables leggibile: nessun dato scritto.");
    process.exit(1);
  }

  const allSessions = Array.from(sessionMap.values()).sort((a, b) => {
    if (b.startTime !== a.startTime) return b.startTime - a.startTime;
    return String(a.id).localeCompare(String(b.id));
  });

  const { iconCache, fetchedCount } = await resolveMissingIcons(allSessions, args.outDir, args.quiet);

  // Prune any previously stored live session that is no longer active when includeLive is false
  const catalog = DataModel.buildCatalog(allSessions);
  const contentHash = computeContentHash(allSessions, catalog);

  let prevHash = null;
  if (fs.existsSync(manifestPath)) {
    try {
      prevHash = JSON.parse(fs.readFileSync(manifestPath, "utf8")).contentHash || null;
    } catch (_) {}
  }

  if (prevHash === contentHash && newSessions.length === 0 && updatedSessions.length === 0 && fetchedCount === 0) {
    if (!args.quiet) {
      console.log(`[FST Sync] Up to date (${allSessions.length} sessions, hash ${contentHash}). Nothing to do.`);
    }
    return;
  }

  const manifest = DataModel.buildManifest(allSessions, catalog, {
    updatedAt: new Date().toISOString(),
    contentHash,
  });

  if (args.dryRun) {
    console.log(
      `[FST Sync] Dry run: ${allSessions.length} total sessions (+${newSessions.length} new, ~${updatedSessions.length} updated), ` +
      `${catalog.zones.length} zones, ${catalog.mobs.length} mobs, ${catalog.items.length} unique items.`
    );
    return;
  }

  fs.mkdirSync(sessionsDir, { recursive: true });
  let filesWritten = 0;
  for (const s of allSessions) {
    const filePath = path.join(sessionsDir, s.file);
    if (writeJsonIfChanged(filePath, s)) filesWritten++;
  }
  if (Object.keys(iconCache).length > 0) {
    if (writeJsonIfChanged(path.join(args.outDir, "icon-cache.json"), iconCache)) filesWritten++;
  }
  if (writeJsonIfChanged(catalogPath, catalog)) filesWritten++;
  if (writeJsonIfChanged(manifestPath, manifest)) filesWritten++;

  if (!args.quiet) {
    console.log(
      `[FST Sync] Exported ${allSessions.length} sessions (+${newSessions.length} new, ~${updatedSessions.length} updated) ` +
      `-> ${filesWritten} file(s) updated in ${args.outDir}`
    );
  }

  if (args.commit) {
    // Aggiornamento facoltativo, solo sul catalogo reale, mai durante dry-run.
    if (args.push && args.outDir === DEFAULT_OUT_DIR && newSessions.length) {
      try {
        execFileSync(process.execPath, [path.join(__dirname, "fetch-prices.js")],
          { stdio: "inherit", timeout: 12000 });
      } catch (_) {
        console.warn("[FST Sync] Prezzi non aggiornati, continuo con lo storico disponibile.");
      }
    }
    const result = commitAndPush(args.outDir, newSessions, updatedSessions, args.push, args.quiet);
    // Svuota il file solo se il push è andato a buon fine: è l'unico momento in
    // cui sappiamo che lo storico è al sicuro sul remoto.
    if (result.pushed && !args.keepSource) {
      for (const [file, state] of sourceFiles) {
        if (state.rawCount === 0) continue;  // già vuoto
        if (state.normCount !== state.rawCount) {
          console.warn(
            `[FST Sync] ${file}: ${state.rawCount - state.normCount} sessione/i non interpretabili, file NON svuotato.`
          );
          continue;
        }
        try {
          if (fs.readFileSync(file, "utf8") !== state.text) {
            console.warn("[FST Sync] Salvataggio cambiato durante il sync, sorgente lasciata intatta.");
            continue;
          }
          clearSourceSessions(file, state.db, args.quiet);
        } catch (err) {
          console.warn(`[FST Sync] Impossibile svuotare ${file}: ${err.message}`);
        }
      }
    } else if (result.pushed && args.keepSource && !args.quiet) {
      console.log("[FST Sync] Sorgente lasciata intatta (--keep-source).");
    } else if (!args.quiet && !result.pushed && args.push) {
      console.log("[FST Sync] Push non riuscito: il file sorgente resta intatto (nessun dato perso).");
    }
    if (args.push && result.committed && !result.pushed) {
      // Exit code non zero: il watcher (auto-sync.sh) lo tratta come guasto e
      // manda la notifica desktop, senza aver perso nessun dato.
      process.exitCode = 1;
    }
  }
}

main().catch((err) => {
  console.error("[FST Sync] Fatal error:", err);
  process.exit(1);
});
