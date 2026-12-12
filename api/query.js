"use strict";

const fs = require("fs");
const path = require("path");
const DataModel = require("../dashboard/data_model.js");

const DATA_DIR = path.resolve(__dirname, "..", "dashboard", "data");

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (_) {
    return fallback;
  }
}

module.exports = function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method && req.method !== "GET") {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "Method not allowed. Use GET." }));
    return;
  }

  const query = req.query || {};
  const manifest = readJsonSafe(path.join(DATA_DIR, "manifest.json"), {
    schemaVersion: 1,
    updatedAt: null,
    totals: {},
    characters: [],
    sessions: [],
  });

  // Single session lookup: /api/query?sessionId=<id>
  if (query.sessionId) {
    const target = (manifest.sessions || []).find((s) => s.id === query.sessionId);
    if (!target) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "Session not found", sessionId: query.sessionId }));
      return;
    }
    const sessionFile = path.join(DATA_DIR, "sessions", path.basename(target.file));
    const fullSession = readJsonSafe(sessionFile, null);
    if (!fullSession) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "Session file missing", sessionId: query.sessionId }));
      return;
    }
    res.statusCode = 200;
    res.end(JSON.stringify({ updatedAt: manifest.updatedAt, session: fullSession }));
    return;
  }

  const validEntities = ["items", "mobs", "zones", "quests", "dungeons", "characters", "sessions", "professions", "gathered"];
  const entity = String(query.entity || "items").toLowerCase();
  if (!validEntities.includes(entity)) {
    res.statusCode = 400;
    res.end(JSON.stringify({
      error: "Invalid entity",
      allowed: validEntities,
    }));
    return;
  }

  const catalog = readJsonSafe(path.join(DATA_DIR, "catalog.json"), {
    schemaVersion: 1,
    characters: [],
    zones: [],
    mobs: [],
    items: [],
    quests: [],
    dungeons: [],
  });

  const result = DataModel.queryCatalog(catalog, manifest, {
    entity,
    q: query.q,
    character: query.character,
    zone: query.zone,
    minQuality: query.minQuality,
    status: query.status,
    completed: query.completed,
    sort: query.sort,
    dir: query.dir,
    limit: query.limit,
    offset: query.offset,
  });

  res.statusCode = 200;
  res.end(JSON.stringify({
    updatedAt: manifest.updatedAt,
    totals: manifest.totals,
    ...result,
  }));
};
