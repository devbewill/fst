(function () {
  "use strict";

  var STORAGE_KEY = "fst_dashboard_sessions_v1";
  var DM = window.FSTDataModel;

  var CLASS_COLORS = {
    WARRIOR: "#C69B6D",
    PALADIN: "#F48CBA",
    HUNTER: "#AAD372",
    ROGUE: "#FFF468",
    PRIEST: "#FFFFFF",
    SHAMAN: "#0070DD",
    MAGE: "#3FC7EB",
    WARLOCK: "#8788EE",
    DRUID: "#FF7C0A",
    UNKNOWN: "#94A3B8",
  };

  var QUALITY_LABELS = {
    0: "Scadente",
    1: "Comune",
    2: "Pregiato",
    3: "Raro",
    4: "Epico",
    5: "Leggendario",
  };

  var QUERY_ENTITIES = [
    { id: "items", label: "Oggetti & Drop", defaultSort: "totalCount" },
    { id: "mobs", label: "Mob", defaultSort: "totalKills" },
    { id: "zones", label: "Zone", defaultSort: "timeSpent" },
    { id: "quests", label: "Quest", defaultSort: "timestamp" },
    { id: "dungeons", label: "Dungeon", defaultSort: "startTime" },
    { id: "characters", label: "Personaggi", defaultSort: "totalDuration" },
  ];

  var QUERY_SORT_OPTIONS = {
    items: [
      { value: "totalCount", label: "Quantita' totale" },
      { value: "quality", label: "Qualita'" },
      { value: "bestDropRate", label: "Drop rate max %" },
      { value: "sessionsCount", label: "Sessioni" },
      { value: "itemName", label: "Nome A-Z" },
    ],
    mobs: [
      { value: "totalKills", label: "Uccisioni totali" },
      { value: "totalDrops", label: "Drop totali" },
      { value: "sessionsCount", label: "Sessioni" },
      { value: "name", label: "Nome A-Z" },
    ],
    zones: [
      { value: "timeSpent", label: "Tempo trascorso" },
      { value: "kills", label: "Mob uccisi" },
      { value: "killsPerHour", label: "Kill / ora" },
      { value: "visits", label: "Visite" },
      { value: "name", label: "Nome A-Z" },
    ],
    quests: [
      { value: "timestamp", label: "Data / ora" },
      { value: "xpReward", label: "XP ricompensa" },
      { value: "moneyReward", label: "Gold ricompensa" },
      { value: "title", label: "Titolo A-Z" },
    ],
    dungeons: [
      { value: "startTime", label: "Data run" },
      { value: "duration", label: "Durata" },
      { value: "kills", label: "Mob uccisi" },
      { value: "bossesCount", label: "Boss sconfitti" },
      { value: "name", label: "Nome A-Z" },
    ],
    characters: [
      { value: "totalDuration", label: "Tempo totale" },
      { value: "totalGoldDelta", label: "Bilancio Gold" },
      { value: "totalKills", label: "Mob uccisi" },
      { value: "sessionsCount", label: "Sessioni" },
    ],
  };

  var state = {
    sourceMode: "none", // "hosted" | "local" | "demo" | "none"
    isHttp: window.location.protocol === "http:" || window.location.protocol === "https:",
    manifest: null,
    catalog: null,
    sessions: [],         // array of session summaries or full sessions
    sessionCache: {},     // id -> full normalized session
    loadingSessionId: null,
    selectedId: "global", // "global" | "query" | session.id
    activeTab: "zones",   // "zones" | "quests" | "dungeons"
    characterFilter: "ALL",
    searchQuery: "",
    minQuality: 0,
    fileHandle: null,
    sourceLabel: "Nessun file caricato",
    query: {
      entity: "items",
      q: "",
      zone: "ALL",
      minQuality: 0,
      status: "ALL",
      completed: "all",
      sort: "totalCount",
      dir: "desc",
    },
  };

  // -------------------------------------------------------------------------
  // Formatting Helpers
  // -------------------------------------------------------------------------

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatDuration(seconds) {
    var s = Math.max(0, Math.floor(Number(seconds) || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var pad = function (n) { return n < 10 ? "0" + n : String(n); };
    if (h > 0) return pad(h) + ":" + pad(m) + ":" + pad(sec);
    return pad(m) + ":" + pad(sec);
  }

  function formatDateTime(ts) {
    if (!ts) return "—";
    var d = new Date(Number(ts) * 1000);
    return d.toLocaleString("it-IT", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function formatIsoShort(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString("it-IT", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function formatClock(ts) {
    if (!ts) return "--:--:--";
    var d = new Date(Number(ts) * 1000);
    return d.toLocaleTimeString("it-IT");
  }

  function formatMoneyHtml(copper, showSign) {
    var val = Math.round(Number(copper) || 0);
    var sign = "";
    var cls = "";
    if (showSign) {
      if (val > 0) { sign = "+"; cls = "money-pos"; }
      else if (val < 0) { sign = "-"; cls = "money-neg"; }
    } else if (val < 0) {
      sign = "-";
    }
    var abs = Math.abs(val);
    var g = Math.floor(abs / 10000);
    var s = Math.floor((abs % 10000) / 100);
    var c = abs % 100;

    var parts = [];
    if (g > 0) parts.push('<span class="coin-g">' + g + "g</span>");
    if (s > 0 || g > 0) parts.push('<span class="coin-s">' + s + "s</span>");
    parts.push('<span class="coin-c">' + c + "c</span>");

    return '<span class="' + cls + '">' + sign + parts.join(" ") + "</span>";
  }

  // -------------------------------------------------------------------------
  // Data Loading (Hosted Static JSON + Local Lua + Demo)
  // -------------------------------------------------------------------------

  function setLocalSessions(list, sourceLabel, mode, persist) {
    list.sort(function (a, b) { return b.startTime - a.startTime; });

    var cache = {};
    list.forEach(function (s) { cache[s.id] = s; });

    var catalog = DM.buildCatalog(list);
    var manifest = DM.buildManifest(list, catalog, {
      updatedAt: new Date().toISOString(),
    });

    state.sourceMode = mode;
    state.manifest = manifest;
    state.catalog = catalog;
    state.sessions = manifest.sessions;
    state.sessionCache = cache;
    state.loadingSessionId = null;
    state.sourceLabel = sourceLabel || "File caricato";
    state.selectedId = list.length > 0 ? list[0].id : "global";

    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          sessions: list,
          sourceLabel: state.sourceLabel,
        }));
      } catch (_) {}
    }

    render();
  }

  function loadFromLuaText(luaText, sourceLabel) {
    var parsed = window.LuaSavedVarsParser.parseSavedVariables(luaText);
    var db = parsed.ForeverSessionTrackerDB;
    if (!db || typeof db !== "object") {
      throw new Error("Variabile 'ForeverSessionTrackerDB' non trovata nel file selezionato.");
    }

    var list = [];
    DM.asArray(db.sessions).forEach(function (s) {
      var norm = DM.normalizeSession(s, false);
      if (norm) list.push(norm);
    });
    if (db.activeSession && typeof db.activeSession === "object") {
      var liveNorm = DM.normalizeSession(db.activeSession, true);
      if (liveNorm) list.push(liveNorm);
    }

    setLocalSessions(list, sourceLabel || "File .lua", "local", true);
  }

  async function loadHostedData(silentIfEmpty) {
    if (!state.isHttp) return false;
    try {
      var bust = "t=" + Date.now();
      var resArr = await Promise.all([
        fetch("data/manifest.json?" + bust, { cache: "no-store" }),
        fetch("data/catalog.json?" + bust, { cache: "no-store" }),
      ]);
      if (!resArr[0].ok || !resArr[1].ok) return false;

      var manifest = await resArr[0].json();
      var catalog = await resArr[1].json();
      var sessions = Array.isArray(manifest.sessions) ? manifest.sessions : [];

      if (sessions.length === 0 && silentIfEmpty) {
        state.sourceMode = "hosted";
        state.manifest = manifest;
        state.catalog = catalog;
        state.sessions = [];
        state.sessionCache = {};
        state.sourceLabel = "Webapp pronta (0 sessioni sincronizzate)";
        render();
        return true;
      }

      state.sourceMode = "hosted";
      state.manifest = manifest;
      state.catalog = catalog;
      state.sessions = sessions;
      state.sessionCache = {};
      state.loadingSessionId = null;

      var updatedText = manifest.updatedAt ? " · agg. " + formatIsoShort(manifest.updatedAt) : "";
      state.sourceLabel = "Sync Git/Vercel (" + sessions.length + " sessioni" + updatedText + ")";

      if (sessions.length > 0) {
        if (state.selectedId !== "global" && state.selectedId !== "query") {
          var stillExists = sessions.some(function (s) { return s.id === state.selectedId; });
          if (!stillExists) state.selectedId = sessions[0].id;
        } else if (state.selectedId === "global" && !silentIfEmpty) {
          // keep current view on manual refresh
        }
        if (state.selectedId !== "global" && state.selectedId !== "query") {
          await ensureSessionLoaded(state.selectedId, false);
        }
      } else {
        state.selectedId = "global";
      }

      render();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function ensureSessionLoaded(sessionId, shouldRender) {
    if (!sessionId || sessionId === "global" || sessionId === "query") return null;
    if (state.sessionCache[sessionId]) return state.sessionCache[sessionId];
    if (state.sourceMode !== "hosted") return null;

    var summary = null;
    for (var i = 0; i < state.sessions.length; i++) {
      if (state.sessions[i].id === sessionId) {
        summary = state.sessions[i];
        break;
      }
    }
    if (!summary || !summary.file) return null;

    state.loadingSessionId = sessionId;
    if (shouldRender) render();

    try {
      var hash = (state.manifest && state.manifest.contentHash) ? state.manifest.contentHash : Date.now();
      var resp = await fetch("data/sessions/" + encodeURIComponent(summary.file) + "?v=" + encodeURIComponent(hash), {
        cache: "no-store",
      });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      var raw = await resp.json();
      var norm = DM.normalizeSession(raw, Boolean(raw.isLive));
      state.sessionCache[sessionId] = norm;
      state.loadingSessionId = null;
      if (shouldRender) render();
      return norm;
    } catch (err) {
      state.loadingSessionId = null;
      if (shouldRender) render();
      console.error("Errore caricamento sessione:", err);
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Demo Data (realistic WoW Forever Classic+ sample)
  // -------------------------------------------------------------------------

  function loadDemoData() {
    var now = Math.floor(Date.now() / 1000);
    var s1Start = now - 14400;
    var s2Start = now - 98000;

    var demoSessions = [
      {
        id: "Aldric-WoW Forever-" + s1Start,
        character: {
          name: "Aldric",
          realm: "WoW Forever",
          fullName: "Aldric-WoW Forever",
          class: "PALADIN",
          classLocalized: "Paladin",
          levelStart: 18,
          levelEnd: 20,
          faction: "Alliance",
        },
        startTime: s1Start,
        endTime: s1Start + 5820,
        duration: 5820,
        goldStart: 42580,
        goldEnd: 118450,
        currentZone: "Westfall",
        zonesOrder: ["Stormwind City", "Westfall", "The Deadmines"],
        zones: {
          "Stormwind City": {
            name: "Stormwind City",
            subZones: { "Trade District": true, "Cathedral Square": true },
            visits: 2,
            timeSpent: 640,
            killsTotal: 0,
            mobs: {},
          },
          "Westfall": {
            name: "Westfall",
            subZones: { "Sentinel Hill": true, "Moonbrook": true },
            visits: 2,
            timeSpent: 2340,
            killsTotal: 34,
            mobs: {
              "Defias Pillager": {
                name: "Defias Pillager",
                npcID: 589,
                kills: 19,
                drops: {
                  "item:2589": { itemID: 2589, itemName: "Linen Cloth", quality: 1, count: 14 },
                  "item:1931": { itemID: 1931, itemName: "Red Defias Bandana", quality: 1, count: 11 },
                  "item:1413": { itemID: 1413, itemName: "Feeble Sword of the Tiger", quality: 2, count: 1 },
                },
              },
              "Harvest Watcher": {
                name: "Harvest Watcher",
                npcID: 114,
                kills: 15,
                drops: {
                  "item:1519": { itemID: 1519, itemName: "Okra", quality: 0, count: 6 },
                  "item:2725": { itemID: 2725, itemName: "Green Hills of Stranglethorn - Page 1", quality: 1, count: 1 },
                },
              },
            },
          },
          "The Deadmines": {
            name: "The Deadmines",
            subZones: { "Ironclad Cove": true, "Goblin Foundry": true },
            visits: 1,
            timeSpent: 2840,
            killsTotal: 62,
            mobs: {
              "Defias Miner": {
                name: "Defias Miner",
                npcID: 598,
                kills: 28,
                drops: {
                  "item:2592": { itemID: 2592, itemName: "Wool Cloth", quality: 1, count: 18 },
                  "item:118": { itemID: 118, itemName: "Minor Healing Potion", quality: 1, count: 4 },
                },
              },
              "Mr. Smite": {
                name: "Mr. Smite",
                npcID: 646,
                kills: 1,
                drops: {
                  "item:5192": { itemID: 5192, itemName: "Smite's Mighty Hammer", quality: 3, count: 1 },
                },
              },
              "Edwin VanCleef": {
                name: "Edwin VanCleef",
                npcID: 639,
                kills: 1,
                drops: {
                  "item:5191": { itemID: 5191, itemName: "Cruel Barb", quality: 3, count: 1 },
                  "item:2874": { itemID: 2874, itemName: "An Unsent Letter", quality: 1, count: 1 },
                },
              },
            },
          },
        },
        quests: {
          accepted: [
            { questID: 166, title: "The Defias Brotherhood", zone: "Westfall", timestamp: s1Start + 900 },
            { questID: 214, title: "Red Silk Bandanas", zone: "Westfall", timestamp: s1Start + 1200 },
          ],
          completed: [
            { questID: 214, title: "Red Silk Bandanas", zone: "Westfall", timestamp: s1Start + 2600, xpReward: 1250, moneyReward: 3500 },
            { questID: 166, title: "The Defias Brotherhood", zone: "Stormwind City", timestamp: s1Start + 5600, xpReward: 2450, moneyReward: 15000 },
          ],
        },
        dungeons: [
          {
            name: "The Deadmines",
            instanceID: 36,
            instanceType: "party",
            difficultyName: "Normal",
            startTime: s1Start + 2800,
            endTime: s1Start + 5640,
            duration: 2840,
            kills: 62,
            completed: true,
            bosses: [
              { name: "Rhahk'Zor", timestamp: s1Start + 3250 },
              { name: "Sneed", timestamp: s1Start + 3900 },
              { name: "Gilnid", timestamp: s1Start + 4400 },
              { name: "Mr. Smite", timestamp: s1Start + 5050 },
              { name: "Edwin VanCleef", timestamp: s1Start + 5580 },
            ],
          },
        ],
      },
      {
        id: "Aldric-WoW Forever-" + s2Start,
        character: {
          name: "Aldric",
          realm: "WoW Forever",
          fullName: "Aldric-WoW Forever",
          class: "PALADIN",
          classLocalized: "Paladin",
          levelStart: 15,
          levelEnd: 18,
          faction: "Alliance",
        },
        startTime: s2Start,
        endTime: s2Start + 4100,
        duration: 4100,
        goldStart: 18900,
        goldEnd: 42580,
        currentZone: "Loch Modan",
        zonesOrder: ["Elwynn Forest", "Loch Modan"],
        zones: {
          "Elwynn Forest": {
            name: "Elwynn Forest",
            subZones: { "Goldshire": true, "Eastvale Logging Camp": true },
            visits: 1,
            timeSpent: 1500,
            killsTotal: 22,
            mobs: {
              "Kobold Geomancer": {
                name: "Kobold Geomancer",
                npcID: 476,
                kills: 14,
                drops: {
                  "item:720": { itemID: 720, itemName: "Large Candle", quality: 1, count: 9 },
                  "item:2216": { itemID: 2216, itemName: "Crumpled Note", quality: 0, count: 3 },
                },
              },
              "Riverpaw Gnoll": {
                name: "Riverpaw Gnoll",
                npcID: 117,
                kills: 8,
                drops: {
                  "item:2589": { itemID: 2589, itemName: "Linen Cloth", quality: 1, count: 5 },
                },
              },
            },
          },
          "Loch Modan": {
            name: "Loch Modan",
            subZones: { "Thelsamar": true, "Stonesplinter Valley": true },
            visits: 1,
            timeSpent: 2600,
            killsTotal: 29,
            mobs: {
              "Stonesplinter Trogg": {
                name: "Stonesplinter Trogg",
                npcID: 1161,
                kills: 29,
                drops: {
                  "item:2842": { itemID: 2842, itemName: "Silver Bar", quality: 1, count: 2 },
                  "item:3185": { itemID: 3185, itemName: "Trogg Club of Strength", quality: 2, count: 1 },
                },
              },
            },
          },
        },
        quests: {
          accepted: [
            { questID: 267, title: "The Trogg Threat", zone: "Loch Modan", timestamp: s2Start + 1800 },
          ],
          completed: [
            { questID: 267, title: "The Trogg Threat", zone: "Loch Modan", timestamp: s2Start + 3900, xpReward: 1100, moneyReward: 2500 },
          ],
        },
        dungeons: [],
      },
    ];

    var normalized = demoSessions.map(function (s) { return DM.normalizeSession(s, false); });
    setLocalSessions(normalized, "Dati Demo (Esempio)", "demo", false);
  }

  // -------------------------------------------------------------------------
  // Filtering
  // -------------------------------------------------------------------------

  function getFilteredSessions() {
    var q = state.searchQuery.trim().toLowerCase();
    return state.sessions.filter(function (s) {
      if (state.characterFilter !== "ALL" && s.character.fullName !== state.characterFilter) {
        return false;
      }
      if (!q) return true;
      if (s.character.name.toLowerCase().indexOf(q) !== -1) return true;
      if ((s.zonesOrder || []).some(function (z) { return z.toLowerCase().indexOf(q) !== -1; })) return true;

      var full = state.sessionCache[s.id];
      if (!full) return false;

      for (var i = 0; i < full.zonesOrder.length; i++) {
        var z = full.zones[full.zonesOrder[i]];
        if (!z) continue;
        for (var j = 0; j < z.mobs.length; j++) {
          var m = z.mobs[j];
          if (m.name.toLowerCase().indexOf(q) !== -1) return true;
          for (var k = 0; k < m.drops.length; k++) {
            if (m.drops[k].itemName.toLowerCase().indexOf(q) !== -1) return true;
          }
        }
      }
      for (var a = 0; a < full.quests.accepted.length; a++) {
        if (full.quests.accepted[a].title.toLowerCase().indexOf(q) !== -1) return true;
      }
      for (var c = 0; c < full.quests.completed.length; c++) {
        if (full.quests.completed[c].title.toLowerCase().indexOf(q) !== -1) return true;
      }
      for (var d = 0; d < full.dungeons.length; d++) {
        if (full.dungeons[d].name.toLowerCase().indexOf(q) !== -1) return true;
      }
      return false;
    });
  }

  // -------------------------------------------------------------------------
  // Rendering: Sidebar
  // -------------------------------------------------------------------------

  function renderSidebar(filtered) {
    var charSelect = document.getElementById("charFilter");
    var chars = {};
    state.sessions.forEach(function (s) { chars[s.character.fullName] = true; });
    var charOptions = ['<option value="ALL">Tutti i personaggi</option>'];
    Object.keys(chars).sort().forEach(function (c) {
      var sel = state.characterFilter === c ? " selected" : "";
      charOptions.push('<option value="' + escapeHtml(c) + '"' + sel + ">" + escapeHtml(c) + "</option>");
    });
    charSelect.innerHTML = charOptions.join("");

    var listEl = document.getElementById("sessionList");
    var html = [];
    var catItemsCount = state.catalog ? state.catalog.items.length : 0;
    var catMobsCount = state.catalog ? state.catalog.mobs.length : 0;

    html.push(
      '<button class="session-nav-btn ' + (state.selectedId === "global" ? "active" : "") + '" data-select="global">' +
        '<div class="session-item-top">' +
          '<span class="session-char" style="color:var(--gold)">Panoramica Globale</span>' +
          '<span class="pill">' + filtered.length + " sessioni</span>" +
        "</div>" +
        '<div class="session-item-meta">Statistiche aggregate di tutte le sessioni</div>' +
      "</button>"
    );

    html.push(
      '<button class="session-nav-btn ' + (state.selectedId === "query" ? "active" : "") + '" data-select="query">' +
        '<div class="session-item-top">' +
          '<span class="session-char" style="color:var(--accent)">Esplora &amp; Query</span>' +
          '<span class="pill pill-accent">Catalogo</span>' +
        "</div>" +
        '<div class="session-item-meta">' +
          "<span>" + catItemsCount + " drop · " + catMobsCount + " mob</span>" +
          "<span>Cross-session</span>" +
        "</div>" +
      "</button>"
    );

    filtered.forEach(function (s) {
      var classColor = CLASS_COLORS[s.character.class] || CLASS_COLORS.UNKNOWN;
      var activeCls = state.selectedId === s.id ? " active" : "";
      var liveTag = s.isLive ? '<span class="pill pill-live">In corso / Ultima</span>' : "";
      html.push(
        '<button class="session-nav-btn' + activeCls + '" data-select="' + escapeHtml(s.id) + '">' +
          '<div class="session-item-top">' +
            '<span class="session-char" style="color:' + classColor + '">' + escapeHtml(s.character.name) + "</span>" +
            '<span class="session-date">' + escapeHtml(formatDateTime(s.startTime)) + "</span>" +
          "</div>" +
          '<div class="session-item-meta">' +
            "<span>Durata: <strong>" + formatDuration(s.duration) + "</strong></span>" +
            "<span>" + formatMoneyHtml(s.goldDelta, true) + "</span>" +
          "</div>" +
          '<div class="session-item-tags">' +
            liveTag +
            '<span class="pill">' + (s.zonesOrder ? s.zonesOrder.length : 0) + " zone</span>" +
            '<span class="pill">' + s.totals.kills + " kill</span>" +
            '<span class="pill">' + s.totals.questsCompleted + " quest</span>" +
            (s.totals.dungeons > 0 ? '<span class="pill">' + s.totals.dungeons + " dungeon</span>" : "") +
          "</div>" +
        "</button>"
      );
    });

    listEl.innerHTML = html.join("");
    listEl.querySelectorAll("[data-select]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var nextId = btn.getAttribute("data-select");
        state.selectedId = nextId;
        if (nextId !== "global" && nextId !== "query" && !state.sessionCache[nextId] && state.sourceMode === "hosted") {
          ensureSessionLoaded(nextId, true);
        } else {
          render();
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  // Rendering: Global View
  // -------------------------------------------------------------------------

  function renderGoldChart(sessions) {
    if (sessions.length === 0) return "";
    var ordered = sessions.slice().reverse();
    var width = Math.max(460, ordered.length * 64);
    var height = 170;
    var padX = 40;
    var padY = 24;
    var plotW = width - padX * 2;
    var plotH = height - padY * 2;

    var values = ordered.map(function (s) { return s.goldDelta / 10000; });
    var minV = Math.min(0, Math.min.apply(null, values));
    var maxV = Math.max(1, Math.max.apply(null, values));
    var span = Math.max(1, maxV - minV);

    var zeroY = padY + plotH - ((0 - minV) / span) * plotH;
    var points = ordered.map(function (s, idx) {
      var x = ordered.length === 1 ? padX + plotW / 2 : padX + (idx / (ordered.length - 1)) * plotW;
      var y = padY + plotH - ((values[idx] - minV) / span) * plotH;
      return { x: x, y: y, g: values[idx], label: s.character.name + " (" + formatDuration(s.duration) + ")" };
    });

    var poly = points.map(function (p) { return p.x.toFixed(1) + "," + p.y.toFixed(1); }).join(" ");
    var circles = points.map(function (p) {
      var fill = p.g >= 0 ? "#4ade80" : "#f87171";
      return '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="4.5" fill="' + fill + '" stroke="#090d16" stroke-width="1.5">' +
        "<title>" + escapeHtml(p.label + ": " + p.g.toFixed(2) + "g") + "</title></circle>" +
        '<text x="' + p.x.toFixed(1) + '" y="' + (p.y - 9).toFixed(1) + '" fill="#cbd5e1" font-size="10" text-anchor="middle">' +
        (p.g >= 0 ? "+" : "") + p.g.toFixed(1) + "g</text>";
    }).join("");

    return (
      '<div class="panel">' +
        '<h3 class="panel-title">Andamento Bilancio Gold per Sessione</h3>' +
        '<div class="chart-box">' +
          '<svg width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">' +
            '<line x1="' + padX + '" y1="' + zeroY.toFixed(1) + '" x2="' + (width - padX) + '" y2="' + zeroY.toFixed(1) + '" stroke="#334155" stroke-dasharray="4 4"/>' +
            (points.length > 1 ? '<polyline fill="none" stroke="#f5c451" stroke-width="2.5" points="' + poly + '"/>' : "") +
            circles +
          "</svg>" +
        "</div>" +
      "</div>"
    );
  }

  function renderGlobalView(filtered) {
    var totalDuration = 0;
    var totalGoldDelta = 0;
    var totalKills = 0;
    var totalDrops = 0;
    var totalQAcc = 0;
    var totalQComp = 0;
    var totalDungeons = 0;

    filtered.forEach(function (s) {
      totalDuration += s.duration;
      totalGoldDelta += s.goldDelta;
      totalKills += s.totals.kills;
      totalDrops += s.totals.drops;
      totalQAcc += s.totals.questsAccepted;
      totalQComp += s.totals.questsCompleted;
      totalDungeons += s.totals.dungeons;
    });

    var zonesRes = DM.queryCatalog(state.catalog, state.manifest, {
      entity: "zones",
      character: state.characterFilter,
      q: state.searchQuery,
      sort: "timeSpent",
      dir: "desc",
    });
    var topZones = zonesRes.items;
    var maxZoneTime = topZones.length > 0 ? Math.max(1, topZones[0].timeSpent) : 1;

    var dungeonsRes = DM.queryCatalog(state.catalog, state.manifest, {
      entity: "dungeons",
      character: state.characterFilter,
      q: state.searchQuery,
      sort: "startTime",
      dir: "desc",
    });
    var dungeonRuns = dungeonsRes.items;

    var gph = totalDuration > 0 ? Math.round((totalGoldDelta / totalDuration) * 3600) : 0;

    var zoneBarsHtml = topZones.slice(0, 12).map(function (z) {
      var pct = Math.min(100, Math.round((z.timeSpent / maxZoneTime) * 100));
      return (
        '<div class="zone-bar-row">' +
          "<div><strong>" + escapeHtml(z.name) + "</strong></div>" +
          '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div>' +
          '<div style="text-align:right;color:var(--text-muted)">' + formatDuration(z.timeSpent) + " · " + z.kills + " kill</div>" +
        "</div>"
      );
    }).join("") || '<p style="color:var(--text-muted)">Nessuna zona registrata.</p>';

    var dungeonRowsHtml = dungeonRuns.map(function (dg) {
      return (
        "<tr>" +
          "<td><strong>" + escapeHtml(dg.name) + "</strong>" + (dg.difficultyName ? " (" + escapeHtml(dg.difficultyName) + ")" : "") + "</td>" +
          "<td>" + escapeHtml(dg.characterName || dg.character) + "</td>" +
          "<td>" + escapeHtml(formatDateTime(dg.startTime)) + "</td>" +
          "<td><strong>" + formatDuration(dg.duration) + "</strong></td>" +
          "<td>" + dg.kills + "</td>" +
          "<td>" + (dg.completed ? '<span class="money-pos">Completato</span>' : '<span style="color:var(--text-muted)">Uscito</span>') + "</td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="session-header">' +
        "<div>" +
          "<h2>Panoramica Globale</h2>" +
          '<div class="session-subtitle">Aggregato su ' + filtered.length + " sessioni</div>" +
        "</div>" +
        '<button class="btn" id="openQueryShortcutBtn">Apri Esplora &amp; Query</button>' +
      "</div>" +
      '<div class="kpi-grid">' +
        '<div class="kpi-card"><div class="kpi-label">Tempo Totale</div><div class="kpi-value" style="color:var(--accent)">' + formatDuration(totalDuration) + '</div><div class="kpi-sub">' + filtered.length + " sessioni</div></div>" +
        '<div class="kpi-card"><div class="kpi-label">Bilancio Gold</div><div class="kpi-value">' + formatMoneyHtml(totalGoldDelta, true) + '</div><div class="kpi-sub">Media: ' + formatMoneyHtml(gph, true) + "/ora</div></div>" +
        '<div class="kpi-card"><div class="kpi-label">Zone Uniche</div><div class="kpi-value">' + topZones.length + "</div></div>" +
        '<div class="kpi-card"><div class="kpi-label">Mob Uccisi</div><div class="kpi-value">' + totalKills + '</div><div class="kpi-sub">' + totalDrops + " drop raccolti</div></div>" +
        '<div class="kpi-card"><div class="kpi-label">Quest</div><div class="kpi-value"><span class="money-pos">' + totalQComp + "</span> / " + totalQAcc + '</div><div class="kpi-sub">Concluse / Prese</div></div>' +
        '<div class="kpi-card"><div class="kpi-label">Dungeon</div><div class="kpi-value" style="color:var(--gold)">' + totalDungeons + "</div></div>" +
      "</div>" +
      renderGoldChart(filtered) +
      '<div class="panel"><h3 class="panel-title">Tempo &amp; Kill per Zona (Top 12)</h3>' + zoneBarsHtml + "</div>" +
      '<div class="panel"><h3 class="panel-title">Storico Dungeon</h3>' +
        (dungeonRuns.length === 0
          ? '<p style="color:var(--text-muted)">Nessun dungeon registrato nelle sessioni selezionate.</p>'
          : '<table class="table"><thead><tr><th>Dungeon</th><th>Personaggio</th><th>Data</th><th>Durata</th><th>Kill</th><th>Esito</th></tr></thead><tbody>' + dungeonRowsHtml + "</tbody></table>") +
      "</div>"
    );
  }

  // -------------------------------------------------------------------------
  // Rendering: Query Explorer (Modeled Static Catalog)
  // -------------------------------------------------------------------------

  function buildApiQueryPath() {
    var q = state.query;
    var params = new URLSearchParams();
    params.set("entity", q.entity);
    if (q.q.trim()) params.set("q", q.q.trim());
    if (state.characterFilter !== "ALL") params.set("character", state.characterFilter);
    if (q.zone !== "ALL" && (q.entity === "items" || q.entity === "mobs" || q.entity === "quests")) {
      params.set("zone", q.zone);
    }
    if (q.minQuality > 0 && (q.entity === "items" || q.entity === "mobs")) {
      params.set("minQuality", String(q.minQuality));
    }
    if (q.entity === "quests" && q.status !== "ALL") params.set("status", q.status);
    if (q.entity === "dungeons" && q.completed !== "all") params.set("completed", q.completed);
    if (q.sort) params.set("sort", q.sort);
    if (q.dir) params.set("dir", q.dir);
    return "/api/query?" + params.toString();
  }

  function renderQueryResultsTable(entity, rows) {
    if (rows.length === 0) {
      return '<p style="color:var(--text-muted);margin:8px 0">Nessun risultato corrispondente ai filtri selezionati.</p>';
    }

    if (entity === "items") {
      return (
        '<table class="table"><thead><tr><th>Oggetto</th><th>Qta</th><th>Drop Rate Max</th><th>Droppato da</th><th>Zone</th></tr></thead><tbody>' +
        rows.map(function (it) {
          var srcHtml = (it.sources || []).slice(0, 4).map(function (s) {
            return '<span class="pill">' + escapeHtml(s.mobName) + " · x" + s.count + " (" + s.dropRate + "%)</span>";
          }).join(" ");
          return (
            "<tr>" +
              '<td><strong class="q-' + it.quality + '">' + escapeHtml(it.itemName) + "</strong>" +
                '<div style="font-size:11px;color:var(--text-dim)">' + escapeHtml(QUALITY_LABELS[it.quality] || "") +
                (it.itemID ? " · #" + it.itemID : "") + "</div></td>" +
              '<td><strong style="color:var(--accent)">x' + it.totalCount + "</strong></td>" +
              "<td>" + it.bestDropRate + "%</td>" +
              '<td><div class="drop-list">' + (srcHtml || "—") + "</div></td>" +
              '<td style="color:var(--text-muted);font-size:12px">' + escapeHtml((it.zones || []).join(", ")) + "</td>" +
            "</tr>"
          );
        }).join("") +
        "</tbody></table>"
      );
    }

    if (entity === "mobs") {
      return (
        '<table class="table"><thead><tr><th>Mob</th><th>Kill Totali</th><th>Zone</th><th>Drop Registrati</th></tr></thead><tbody>' +
        rows.map(function (m) {
          var minQ = Number(state.query.minQuality) || 0;
          var drops = (m.drops || []).filter(function (d) { return d.quality >= minQ; });
          var dropsHtml = drops.length === 0
            ? '<span style="color:var(--text-dim);font-size:12px">Nessun drop</span>'
            : '<div class="drop-list">' + drops.map(function (d) {
                return '<span class="drop-badge q-' + d.quality + '">[' + escapeHtml(d.itemName) + "] <strong>x" + d.count + "</strong>" +
                  '<span style="color:var(--text-dim);font-size:11px">(' + d.dropRate + "%)</span></span>";
              }).join("") + "</div>";
          return (
            "<tr>" +
              "<td><strong>" + escapeHtml(m.name) + "</strong>" +
                (m.npcID ? '<div style="font-size:11px;color:var(--text-dim)">NPC #' + m.npcID + "</div>" : "") + "</td>" +
              '<td><strong style="color:var(--accent)">' + m.totalKills + "</strong></td>" +
              '<td style="color:var(--text-muted);font-size:12px">' + escapeHtml((m.zones || []).join(", ")) + "</td>" +
              "<td>" + dropsHtml + "</td>" +
            "</tr>"
          );
        }).join("") +
        "</tbody></table>"
      );
    }

    if (entity === "zones") {
      return (
        '<table class="table"><thead><tr><th>Zona</th><th>Tempo Totale</th><th>Visite</th><th>Kill</th><th>Kill/ora</th><th>Top Mob</th></tr></thead><tbody>' +
        rows.map(function (z) {
          var mobsHtml = (z.topMobs || []).map(function (m) {
            return '<span class="pill">' + escapeHtml(m.name) + " (" + m.kills + ")</span>";
          }).join(" ");
          return (
            "<tr>" +
              "<td><strong>" + escapeHtml(z.name) + "</strong>" +
                (z.subZones && z.subZones.length > 0 ? '<div style="font-size:11px;color:var(--text-dim)">' + escapeHtml(z.subZones.slice(0, 4).join(", ")) + "</div>" : "") + "</td>" +
              '<td><strong style="color:var(--accent)">' + formatDuration(z.timeSpent) + "</strong></td>" +
              "<td>" + z.visits + "</td>" +
              "<td>" + z.kills + "</td>" +
              "<td>" + z.killsPerHour + "</td>" +
              '<td><div class="drop-list">' + (mobsHtml || "—") + "</div></td>" +
            "</tr>"
          );
        }).join("") +
        "</tbody></table>"
      );
    }

    if (entity === "quests") {
      return (
        '<table class="table"><thead><tr><th>Quest</th><th>Stato</th><th>Zona</th><th>Personaggio</th><th>Data</th><th>Ricompensa</th></tr></thead><tbody>' +
        rows.map(function (q) {
          var statusBadge = q.status === "completed"
            ? '<span class="pill pill-live">Conclusa</span>'
            : '<span class="pill">Presa</span>';
          var reward = [];
          if (q.xpReward > 0) reward.push(q.xpReward + " XP");
          if (q.moneyReward > 0) reward.push(formatMoneyHtml(q.moneyReward));
          return (
            "<tr>" +
              "<td><strong>" + escapeHtml(q.title) + "</strong></td>" +
              "<td>" + statusBadge + "</td>" +
              "<td>" + escapeHtml(q.zone) + "</td>" +
              "<td>" + escapeHtml(q.characterName || q.character) + "</td>" +
              '<td style="color:var(--text-muted);font-size:12px">' + escapeHtml(formatDateTime(q.timestamp)) + "</td>" +
              "<td>" + (reward.join(" · ") || "—") + "</td>" +
            "</tr>"
          );
        }).join("") +
        "</tbody></table>"
      );
    }

    if (entity === "dungeons") {
      return (
        '<table class="table"><thead><tr><th>Dungeon</th><th>Personaggio</th><th>Data</th><th>Durata</th><th>Kill</th><th>Boss</th><th>Esito</th></tr></thead><tbody>' +
        rows.map(function (dg) {
          return (
            "<tr>" +
              "<td><strong>" + escapeHtml(dg.name) + "</strong>" + (dg.difficultyName ? " (" + escapeHtml(dg.difficultyName) + ")" : "") + "</td>" +
              "<td>" + escapeHtml(dg.characterName || dg.character) + "</td>" +
              '<td style="color:var(--text-muted);font-size:12px">' + escapeHtml(formatDateTime(dg.startTime)) + "</td>" +
              '<td><strong style="color:var(--accent)">' + formatDuration(dg.duration) + "</strong></td>" +
              "<td>" + dg.kills + "</td>" +
              "<td>" + dg.bossesCount + "</td>" +
              "<td>" + (dg.completed ? '<span class="money-pos">Completato</span>' : '<span style="color:var(--text-muted)">Uscito</span>') + "</td>" +
            "</tr>"
          );
        }).join("") +
        "</tbody></table>"
      );
    }

    if (entity === "characters") {
      return (
        '<table class="table"><thead><tr><th>Personaggio</th><th>Livello</th><th>Sessioni</th><th>Tempo Totale</th><th>Bilancio Gold</th><th>Gold/h</th><th>Kill / Quest</th></tr></thead><tbody>' +
        rows.map(function (c) {
          var classColor = CLASS_COLORS[c.class] || CLASS_COLORS.UNKNOWN;
          return (
            "<tr>" +
              '<td><strong style="color:' + classColor + '">' + escapeHtml(c.name) + "</strong>" +
                '<div style="font-size:11px;color:var(--text-dim)">' + escapeHtml(c.classLocalized || c.class) + " · " + escapeHtml(c.realm) + "</div></td>" +
              "<td>" + c.levelMin + (c.levelMax !== c.levelMin ? " → " + c.levelMax : "") + "</td>" +
              "<td>" + c.sessionsCount + "</td>" +
              '<td><strong style="color:var(--accent)">' + formatDuration(c.totalDuration) + "</strong></td>" +
              "<td>" + formatMoneyHtml(c.totalGoldDelta, true) + "</td>" +
              "<td>" + formatMoneyHtml(c.goldPerHour, true) + "/h</td>" +
              "<td>" + c.totalKills + " kill · " + c.questsCompleted + " quest</td>" +
            "</tr>"
          );
        }).join("") +
        "</tbody></table>"
      );
    }

    return "";
  }

  function renderQueryView() {
    var q = state.query;
    var result = DM.queryCatalog(state.catalog, state.manifest, {
      entity: q.entity,
      q: q.q,
      character: state.characterFilter,
      zone: q.zone,
      minQuality: q.minQuality,
      status: q.status,
      completed: q.completed,
      sort: q.sort,
      dir: q.dir,
    });

    var entityTabsHtml = QUERY_ENTITIES.map(function (e) {
      var active = q.entity === e.id ? " active" : "";
      var count = (state.catalog && Array.isArray(state.catalog[e.id])) ? state.catalog[e.id].length : 0;
      return '<button class="tab-btn' + active + '" data-q-entity="' + e.id + '">' + e.label + " (" + count + ")</button>";
    }).join("");

    var zoneOptions = ['<option value="ALL">Tutte le zone</option>'];
    if (state.catalog && Array.isArray(state.catalog.zones)) {
      state.catalog.zones.slice().sort(function (a, b) {
        return a.name.localeCompare(b.name);
      }).forEach(function (z) {
        var sel = q.zone === z.name ? " selected" : "";
        zoneOptions.push('<option value="' + escapeHtml(z.name) + '"' + sel + ">" + escapeHtml(z.name) + "</option>");
      });
    }

    var sortOpts = (QUERY_SORT_OPTIONS[q.entity] || []).map(function (opt) {
      var sel = q.sort === opt.value ? " selected" : "";
      return '<option value="' + opt.value + '"' + sel + ">" + escapeHtml(opt.label) + "</option>";
    }).join("");

    var extraFilterHtml = "";
    if (q.entity === "items" || q.entity === "mobs") {
      extraFilterHtml +=
        '<select id="qZoneSelect" class="select">' + zoneOptions.join("") + "</select>" +
        '<select id="qQualitySelect" class="select">' +
          '<option value="0"' + (q.minQuality === 0 ? " selected" : "") + ">Tutte le qualita'</option>" +
          '<option value="1"' + (q.minQuality === 1 ? " selected" : "") + ">Comune+</option>" +
          '<option value="2"' + (q.minQuality === 2 ? " selected" : "") + ">Pregiato+ (Verde)</option>" +
          '<option value="3"' + (q.minQuality === 3 ? " selected" : "") + ">Raro+ (Blu)</option>" +
          '<option value="4"' + (q.minQuality === 4 ? " selected" : "") + ">Epico+ (Viola)</option>" +
        "</select>";
    } else if (q.entity === "quests") {
      extraFilterHtml +=
        '<select id="qZoneSelect" class="select">' + zoneOptions.join("") + "</select>" +
        '<select id="qStatusSelect" class="select">' +
          '<option value="ALL"' + (q.status === "ALL" ? " selected" : "") + ">Tutte le quest</option>" +
          '<option value="completed"' + (q.status === "completed" ? " selected" : "") + ">Solo concluse</option>" +
          '<option value="accepted"' + (q.status === "accepted" ? " selected" : "") + ">Solo prese</option>" +
        "</select>";
    } else if (q.entity === "dungeons") {
      extraFilterHtml +=
        '<select id="qCompletedSelect" class="select">' +
          '<option value="all"' + (q.completed === "all" ? " selected" : "") + ">Tutti gli esiti</option>" +
          '<option value="true"' + (q.completed === "true" ? " selected" : "") + ">Solo completati</option>" +
          '<option value="false"' + (q.completed === "false" ? " selected" : "") + ">Solo usciti</option>" +
        "</select>";
    }

    var apiPath = buildApiQueryPath();

    return (
      '<div class="session-header">' +
        "<div>" +
          "<h2>Esplora &amp; Query Cross-Sessione</h2>" +
          '<div class="session-subtitle">Interroga il catalogo statico modellato (senza database) su tutte le tue sessioni</div>' +
        "</div>" +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<button class="btn btn-sm" id="copyApiUrlBtn">Copia API URL</button>' +
          '<button class="btn btn-sm" id="exportQueryJsonBtn">Scarica JSON</button>' +
        "</div>" +
      "</div>" +
      '<div class="tabs">' + entityTabsHtml + "</div>" +
      '<div class="panel">' +
        '<div class="query-toolbar">' +
          '<input id="qSearchInput" class="input" type="search" value="' + escapeHtml(q.q) + '" placeholder="Filtra per nome, mob, zona, drop...">' +
          extraFilterHtml +
          '<select id="qSortSelect" class="select">' + sortOpts + "</select>" +
          '<select id="qDirSelect" class="select">' +
            '<option value="desc"' + (q.dir === "desc" ? " selected" : "") + ">Decrescente</option>" +
            '<option value="asc"' + (q.dir === "asc" ? " selected" : "") + ">Crescente</option>" +
          "</select>" +
        "</div>" +
        '<div class="query-meta-bar">' +
          "<span><strong>" + result.count + "</strong> risultati trovati</span>" +
          '<span class="api-url-code">GET ' + escapeHtml(apiPath) + "</span>" +
        "</div>" +
        '<div style="overflow-x:auto">' + renderQueryResultsTable(q.entity, result.items) + "</div>" +
      "</div>"
    );
  }

  function bindQueryViewEvents(mainEl) {
    mainEl.querySelectorAll("[data-q-entity]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var nextEntity = btn.getAttribute("data-q-entity");
        state.query.entity = nextEntity;
        var def = QUERY_ENTITIES.find(function (e) { return e.id === nextEntity; });
        state.query.sort = def ? def.defaultSort : "";
        state.query.dir = "desc";
        renderMain(getFilteredSessions());
      });
    });

    var searchEl = document.getElementById("qSearchInput");
    if (searchEl) {
      searchEl.addEventListener("input", function (e) {
        var pos = e.target.selectionStart;
        state.query.q = e.target.value;
        renderMain(getFilteredSessions());
        var nextInput = document.getElementById("qSearchInput");
        if (nextInput) {
          nextInput.focus();
          if (pos != null) nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    var zoneEl = document.getElementById("qZoneSelect");
    if (zoneEl) {
      zoneEl.addEventListener("change", function (e) {
        state.query.zone = e.target.value;
        renderMain(getFilteredSessions());
      });
    }

    var qualEl = document.getElementById("qQualitySelect");
    if (qualEl) {
      qualEl.addEventListener("change", function (e) {
        state.query.minQuality = Number(e.target.value) || 0;
        renderMain(getFilteredSessions());
      });
    }

    var statusEl = document.getElementById("qStatusSelect");
    if (statusEl) {
      statusEl.addEventListener("change", function (e) {
        state.query.status = e.target.value;
        renderMain(getFilteredSessions());
      });
    }

    var compEl = document.getElementById("qCompletedSelect");
    if (compEl) {
      compEl.addEventListener("change", function (e) {
        state.query.completed = e.target.value;
        renderMain(getFilteredSessions());
      });
    }

    var sortEl = document.getElementById("qSortSelect");
    if (sortEl) {
      sortEl.addEventListener("change", function (e) {
        state.query.sort = e.target.value;
        renderMain(getFilteredSessions());
      });
    }

    var dirEl = document.getElementById("qDirSelect");
    if (dirEl) {
      dirEl.addEventListener("change", function (e) {
        state.query.dir = e.target.value;
        renderMain(getFilteredSessions());
      });
    }

    var copyBtn = document.getElementById("copyApiUrlBtn");
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var fullUrl = (state.isHttp ? window.location.origin : "") + buildApiQueryPath();
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(fullUrl).then(function () {
            copyBtn.textContent = "Copiato!";
            setTimeout(function () { copyBtn.textContent = "Copia API URL"; }, 1400);
          });
        } else {
          window.prompt("URL API Query:", fullUrl);
        }
      });
    }

    var exportBtn = document.getElementById("exportQueryJsonBtn");
    if (exportBtn) {
      exportBtn.addEventListener("click", function () {
        var q = state.query;
        var res = DM.queryCatalog(state.catalog, state.manifest, {
          entity: q.entity,
          q: q.q,
          character: state.characterFilter,
          zone: q.zone,
          minQuality: q.minQuality,
          status: q.status,
          completed: q.completed,
          sort: q.sort,
          dir: q.dir,
        });
        var blob = new Blob([JSON.stringify(res, null, 2)], { type: "application/json" });
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = "fst-query-" + q.entity + ".json";
        a.click();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      });
    }
  }

  // -------------------------------------------------------------------------
  // Rendering: Single Session View
  // -------------------------------------------------------------------------

  function renderZonesTab(session) {
    var q = state.searchQuery.trim().toLowerCase();
    var minQ = Number(state.minQuality) || 0;
    var totalZoneTime = Math.max(1, session.zonesOrder.reduce(function (acc, zName) {
      return acc + ((session.zones[zName] && session.zones[zName].timeSpent) || 0);
    }, 0));

    var barsHtml = session.zonesOrder.map(function (zName) {
      var z = session.zones[zName];
      if (!z) return "";
      var pct = Math.round(((z.timeSpent || 0) / totalZoneTime) * 100);
      return (
        '<div class="zone-bar-row">' +
          "<div><strong>" + escapeHtml(z.name) + "</strong></div>" +
          '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div>' +
          '<div style="text-align:right;color:var(--text-muted)">' + formatDuration(z.timeSpent) + " (" + pct + "%)</div>" +
        "</div>"
      );
    }).join("");

    var qualityBtns = [0, 1, 2, 3, 4].map(function (qv) {
      var active = minQ === qv ? " active" : "";
      var label = qv === 0 ? "Tutte le qualita'" : QUALITY_LABELS[qv] + "+";
      return '<button class="tab-btn btn-sm' + active + '" data-min-quality="' + qv + '">' + label + "</button>";
    }).join("");

    var zoneCardsHtml = session.zonesOrder.map(function (zName) {
      var z = session.zones[zName];
      if (!z) return "";
      var filteredMobs = z.mobs.map(function (m) {
        var drops = m.drops.filter(function (d) {
          if (d.quality < minQ) return false;
          if (!q) return true;
          return d.itemName.toLowerCase().indexOf(q) !== -1 ||
                 m.name.toLowerCase().indexOf(q) !== -1 ||
                 z.name.toLowerCase().indexOf(q) !== -1;
        });
        var mobMatches = !q || m.name.toLowerCase().indexOf(q) !== -1 || z.name.toLowerCase().indexOf(q) !== -1 || drops.length > 0;
        if (!mobMatches) return null;
        if (minQ > 0 && drops.length === 0) return null;
        return { name: m.name, npcID: m.npcID, kills: m.kills, drops: drops };
      }).filter(Boolean);

      var subList = z.subZones.length > 0 ? " · Sottozone: " + z.subZones.join(", ") : "";

      var mobsTable = filteredMobs.length === 0
        ? '<p style="color:var(--text-dim);margin:4px 0">Nessun mob/drop corrispondente ai filtri in questa zona.</p>'
        : '<table class="table"><thead><tr><th style="width:28%">Mob</th><th style="width:10%">Kill</th><th>Drop</th></tr></thead><tbody>' +
            filteredMobs.map(function (m) {
              var dropBadges = m.drops.length === 0
                ? '<span style="color:var(--text-dim);font-size:12px">Nessun drop registrato</span>'
                : '<div class="drop-list">' + m.drops.map(function (d) {
                    var rate = m.kills > 0 ? " (" + ((d.count / m.kills) * 100).toFixed(0) + "%)" : "";
                    return '<span class="drop-badge q-' + d.quality + '">[' + escapeHtml(d.itemName) + "] <strong>x" + d.count + "</strong>" +
                      '<span style="color:var(--text-dim);font-size:11px">' + rate + "</span></span>";
                  }).join("") + "</div>";

              return (
                "<tr>" +
                  "<td><strong>" + escapeHtml(m.name) + "</strong></td>" +
                  '<td><span style="color:var(--accent);font-weight:700">' + m.kills + "</span></td>" +
                  "<td>" + dropBadges + "</td>" +
                "</tr>"
              );
            }).join("") +
          "</tbody></table>";

      return (
        '<div class="zone-card">' +
          '<div class="zone-card-header">' +
            "<div><strong>" + escapeHtml(z.name) + "</strong>" +
              '<span style="color:var(--text-muted);font-size:12px">' + escapeHtml(subList) + "</span>" +
            "</div>" +
            '<div class="session-item-tags" style="margin:0">' +
              '<span class="pill">Visite: ' + z.visits + "</span>" +
              '<span class="pill">Tempo: ' + formatDuration(z.timeSpent) + "</span>" +
              '<span class="pill">' + z.killsTotal + " mob uccisi</span>" +
            "</div>" +
          "</div>" +
          '<div class="zone-card-body">' + mobsTable + "</div>" +
        "</div>"
      );
    }).join("");

    return (
      '<div class="panel"><h3 class="panel-title">Ripartizione Tempo per Zona</h3>' +
        (barsHtml || '<p style="color:var(--text-muted)">Nessuna zona visitata.</p>') +
      "</div>" +
      '<div class="panel">' +
        '<div class="panel-title"><span>Mob Uccisi &amp; Drop per Zona</span></div>' +
        '<div class="filter-row">' + qualityBtns + "</div>" +
        (zoneCardsHtml || '<p style="color:var(--text-muted)">Nessun dato registrato.</p>') +
      "</div>"
    );
  }

  function renderQuestsTab(session) {
    var compRows = session.quests.completed.map(function (q) {
      var reward = [];
      if (q.xpReward > 0) reward.push(q.xpReward + " XP");
      if (q.moneyReward > 0) reward.push(formatMoneyHtml(q.moneyReward));
      return (
        "<tr>" +
          "<td><strong>" + escapeHtml(q.title) + "</strong></td>" +
          "<td>" + escapeHtml(q.zone) + "</td>" +
          "<td>" + formatClock(q.timestamp) + "</td>" +
          "<td>" + (reward.join(" · ") || "—") + "</td>" +
        "</tr>"
      );
    }).join("");

    var accRows = session.quests.accepted.map(function (q) {
      return (
        "<tr>" +
          "<td><strong>" + escapeHtml(q.title) + "</strong></td>" +
          "<td>" + escapeHtml(q.zone) + "</td>" +
          "<td>" + formatClock(q.timestamp) + "</td>" +
        "</tr>"
      );
    }).join("");

    return (
      '<div class="grid-2">' +
        '<div class="panel">' +
          '<h3 class="panel-title">Quest Concluse (' + session.quests.completed.length + ")</h3>" +
          (session.quests.completed.length === 0
            ? '<p style="color:var(--text-muted)">Nessuna quest conclusa in questa sessione.</p>'
            : '<table class="table"><thead><tr><th>Titolo</th><th>Zona</th><th>Ora</th><th>Ricompensa</th></tr></thead><tbody>' + compRows + "</tbody></table>") +
        "</div>" +
        '<div class="panel">' +
          '<h3 class="panel-title">Quest Prese (' + session.quests.accepted.length + ")</h3>" +
          (session.quests.accepted.length === 0
            ? '<p style="color:var(--text-muted)">Nessuna quest presa in questa sessione.</p>'
            : '<table class="table"><thead><tr><th>Titolo</th><th>Zona</th><th>Ora</th></tr></thead><tbody>' + accRows + "</tbody></table>") +
        "</div>" +
      "</div>"
    );
  }

  function renderDungeonsTab(session) {
    if (session.dungeons.length === 0) {
      return '<div class="panel"><h3 class="panel-title">Dungeon della Sessione</h3><p style="color:var(--text-muted)">Nessun dungeon effettuato in questa sessione.</p></div>';
    }

    var cards = session.dungeons.map(function (dg, idx) {
      var statusBadge = dg.completed
        ? '<span class="pill pill-live">Completato</span>'
        : '<span class="pill">Uscito</span>';
      var bossesHtml = dg.bosses.length === 0
        ? '<span style="color:var(--text-dim)">Nessun boss registrato</span>'
        : dg.bosses.map(function (b) {
            return '<span class="drop-badge" style="color:var(--gold)">' + escapeHtml(b.name || "Boss") + "</span>";
          }).join(" ");

      return (
        '<div class="dungeon-card">' +
          '<div class="dungeon-card-top">' +
            "<div><strong>" + (idx + 1) + ". " + escapeHtml(dg.name) + "</strong> " +
              (dg.difficultyName ? '<span style="color:var(--text-muted)">(' + escapeHtml(dg.difficultyName) + ")</span>" : "") +
            "</div>" +
            statusBadge +
          "</div>" +
          '<div class="session-item-tags" style="margin-bottom:8px">' +
            '<span class="pill">Inizio: ' + formatClock(dg.startTime) + "</span>" +
            '<span class="pill">Fine: ' + formatClock(dg.endTime) + "</span>" +
            '<span class="pill" style="color:var(--accent)">Durata: <strong>' + formatDuration(dg.duration) + "</strong></span>" +
            '<span class="pill">Mob uccisi: ' + dg.kills + "</span>" +
          "</div>" +
          '<div style="font-size:12px;color:var(--text-muted)">Boss: ' + bossesHtml + "</div>" +
        "</div>"
      );
    }).join("");

    return '<div class="panel"><h3 class="panel-title">Dungeon della Sessione (' + session.dungeons.length + ")</h3>" + cards + "</div>";
  }

  function renderSessionView(session) {
    var classColor = CLASS_COLORS[session.character.class] || CLASS_COLORS.UNKNOWN;
    var gph = session.duration > 0 ? Math.round((session.goldDelta / session.duration) * 3600) : 0;

    var tabContent = "";
    if (state.activeTab === "quests") tabContent = renderQuestsTab(session);
    else if (state.activeTab === "dungeons") tabContent = renderDungeonsTab(session);
    else tabContent = renderZonesTab(session);

    return (
      '<div class="session-header">' +
        "<div>" +
          '<h2><span style="color:' + classColor + '">' + escapeHtml(session.character.name) + "</span> · " +
            escapeHtml(session.character.classLocalized || "") + " Lv." + session.character.levelStart +
            (session.character.levelEnd !== session.character.levelStart ? " → " + session.character.levelEnd : "") +
          "</h2>" +
          '<div class="session-subtitle">' + escapeHtml(session.character.realm) + " · " +
            escapeHtml(formatDateTime(session.startTime)) + " → " + escapeHtml(formatDateTime(session.endTime)) +
          "</div>" +
        "</div>" +
        (session.isLive ? '<span class="pill pill-live">Sessione attiva / non chiusa con logout</span>' : "") +
      "</div>" +
      '<div class="kpi-grid">' +
        '<div class="kpi-card"><div class="kpi-label">Durata Sessione</div><div class="kpi-value" style="color:var(--accent)">' + formatDuration(session.duration) + "</div></div>" +
        '<div class="kpi-card"><div class="kpi-label">Gold Inizio → Fine</div><div class="kpi-value" style="font-size:15px">' + formatMoneyHtml(session.goldStart) + " → " + formatMoneyHtml(session.goldEnd) + '</div><div class="kpi-sub">Netto: ' + formatMoneyHtml(session.goldDelta, true) + " (" + formatMoneyHtml(gph, true) + "/h)</div></div>" +
        '<div class="kpi-card"><div class="kpi-label">Zone Visitate</div><div class="kpi-value">' + session.zonesOrder.length + "</div></div>" +
        '<div class="kpi-card"><div class="kpi-label">Mob &amp; Drop</div><div class="kpi-value">' + session.totals.kills + '</div><div class="kpi-sub">' + session.totals.drops + " oggetti droppati</div></div>" +
        '<div class="kpi-card"><div class="kpi-label">Quest</div><div class="kpi-value"><span class="money-pos">' + session.totals.questsCompleted + "</span> / " + session.totals.questsAccepted + '</div><div class="kpi-sub">Concluse / Prese</div></div>' +
        '<div class="kpi-card"><div class="kpi-label">Dungeon</div><div class="kpi-value" style="color:var(--gold)">' + session.totals.dungeons + "</div></div>" +
      "</div>" +
      '<div class="tabs">' +
        '<button class="tab-btn ' + (state.activeTab === "zones" ? "active" : "") + '" data-tab="zones">Zone, Mob &amp; Drop</button>' +
        '<button class="tab-btn ' + (state.activeTab === "quests" ? "active" : "") + '" data-tab="quests">Quest (' + (session.totals.questsCompleted + session.totals.questsAccepted) + ")</button>" +
        '<button class="tab-btn ' + (state.activeTab === "dungeons" ? "active" : "") + '" data-tab="dungeons">Dungeon (' + session.totals.dungeons + ")</button>" +
      "</div>" +
      tabContent
    );
  }

  function renderMain(filtered) {
    var mainEl = document.getElementById("mainContent");
    if (state.sessions.length === 0) {
      var hostedHint = state.isHttp
        ? "<p>La webapp e' pronta su Vercel! Appena concludi una sessione in gioco, lo script locale sincronizzera' automaticamente i dati via Git.</p>"
        : "<p>Trascina qui il file <strong>ForeverSessionTracker.lua</strong> oppure clicca su <strong>Carica File (.lua)</strong> in alto.</p>";

      mainEl.innerHTML =
        '<div class="dropzone-empty">' +
          "<h2>Forever Session Tracker</h2>" +
          hostedHint +
          "<p>Percorso SavedVariables WoW Forever:</p>" +
          "<code>&lt;Cartella WoW Forever&gt;/WTF/Account/&lt;TUO_ACCOUNT&gt;/SavedVariables/ForeverSessionTracker.lua</code>" +
          '<div style="margin-top:20px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">' +
            '<button class="btn btn-primary" id="emptyPickBtn">Carica ForeverSessionTracker.lua</button>' +
            '<button class="btn" id="emptyDemoBtn">Prova Dati Demo</button>' +
          "</div>" +
        "</div>";
      document.getElementById("emptyPickBtn").addEventListener("click", triggerFileOpen);
      document.getElementById("emptyDemoBtn").addEventListener("click", loadDemoData);
      return;
    }

    if (state.selectedId === "global") {
      mainEl.innerHTML = renderGlobalView(filtered);
      var shortcut = document.getElementById("openQueryShortcutBtn");
      if (shortcut) {
        shortcut.addEventListener("click", function () {
          state.selectedId = "query";
          render();
        });
      }
      return;
    }

    if (state.selectedId === "query") {
      mainEl.innerHTML = renderQueryView();
      bindQueryViewEvents(mainEl);
      return;
    }

    var selectedSummary = null;
    for (var i = 0; i < filtered.length; i++) {
      if (filtered[i].id === state.selectedId) {
        selectedSummary = filtered[i];
        break;
      }
    }
    if (!selectedSummary) {
      selectedSummary = filtered[0] || null;
      state.selectedId = selectedSummary ? selectedSummary.id : "global";
    }

    if (!selectedSummary) {
      mainEl.innerHTML = renderGlobalView(filtered);
      return;
    }

    var fullSession = state.sessionCache[selectedSummary.id];
    if (!fullSession) {
      mainEl.innerHTML = '<div class="loading-box">Caricamento dettagli sessione...</div>';
      if (state.loadingSessionId !== selectedSummary.id && state.sourceMode === "hosted") {
        ensureSessionLoaded(selectedSummary.id, true);
      }
      return;
    }

    mainEl.innerHTML = renderSessionView(fullSession);

    mainEl.querySelectorAll("[data-tab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.activeTab = btn.getAttribute("data-tab");
        renderMain(filtered);
      });
    });

    mainEl.querySelectorAll("[data-min-quality]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.minQuality = Number(btn.getAttribute("data-min-quality"));
        renderMain(filtered);
      });
    });
  }

  function render() {
    document.getElementById("fileStatus").textContent = state.sourceLabel;
    document.getElementById("reloadFileBtn").style.display = state.fileHandle ? "inline-flex" : "none";
    document.getElementById("refreshHostedBtn").style.display = state.isHttp ? "inline-flex" : "none";

    var filtered = getFilteredSessions();
    renderSidebar(filtered);
    renderMain(filtered);
  }

  // -------------------------------------------------------------------------
  // File Loading & Events
  // -------------------------------------------------------------------------

  async function triggerFileOpen() {
    if (window.showOpenFilePicker) {
      try {
        var handles = await window.showOpenFilePicker({
          types: [{ description: "WoW SavedVariables (.lua)", accept: { "text/plain": [".lua"] } }],
          multiple: false,
        });
        if (handles && handles[0]) {
          state.fileHandle = handles[0];
          var file = await handles[0].getFile();
          var text = await file.text();
          loadFromLuaText(text, file.name);
        }
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    document.getElementById("luaFileInput").click();
  }

  async function reloadCurrentHandle() {
    if (!state.fileHandle) return;
    try {
      var file = await state.fileHandle.getFile();
      var text = await file.text();
      loadFromLuaText(text, file.name + " (aggiornato)");
    } catch (err) {
      alert("Impossibile rileggere il file: " + err.message);
    }
  }

  function handleFileObject(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (ev) {
      try {
        loadFromLuaText(ev.target.result, file.name);
      } catch (err) {
        alert("Errore durante la lettura del file Lua:\n" + err.message);
      }
    };
    reader.readAsText(file);
  }

  document.addEventListener("DOMContentLoaded", async function () {
    document.getElementById("openFileBtn").addEventListener("click", triggerFileOpen);
    document.getElementById("reloadFileBtn").addEventListener("click", reloadCurrentHandle);
    document.getElementById("refreshHostedBtn").addEventListener("click", function () {
      loadHostedData(false);
    });
    document.getElementById("demoBtn").addEventListener("click", loadDemoData);
    document.getElementById("clearBtn").addEventListener("click", function () {
      state.sourceMode = "none";
      state.manifest = null;
      state.catalog = null;
      state.sessions = [];
      state.sessionCache = {};
      state.fileHandle = null;
      state.sourceLabel = "Nessun file caricato";
      localStorage.removeItem(STORAGE_KEY);
      render();
    });

    document.getElementById("luaFileInput").addEventListener("change", function (e) {
      if (e.target.files && e.target.files[0]) {
        state.fileHandle = null;
        handleFileObject(e.target.files[0]);
      }
    });

    document.getElementById("charFilter").addEventListener("change", function (e) {
      state.characterFilter = e.target.value;
      render();
    });

    document.getElementById("searchInput").addEventListener("input", function (e) {
      state.searchQuery = e.target.value;
      render();
    });

    // Global drag-and-drop
    var dragDepth = 0;
    document.addEventListener("dragenter", function (e) {
      e.preventDefault();
      dragDepth++;
      document.body.classList.add("drag-active");
    });
    document.addEventListener("dragover", function (e) {
      e.preventDefault();
    });
    document.addEventListener("dragleave", function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) document.body.classList.remove("drag-active");
    });
    document.addEventListener("drop", function (e) {
      e.preventDefault();
      dragDepth = 0;
      document.body.classList.remove("drag-active");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        state.fileHandle = null;
        handleFileObject(e.dataTransfer.files[0]);
      }
    });

    // 1) If served via HTTP/HTTPS (Vercel or local dev server), load published JSON data automatically
    if (state.isHttp) {
      var loadedHosted = await loadHostedData(true);
      if (loadedHosted && state.sessions.length > 0) {
        return;
      }
    }

    // 2) Fallback: restore locally cached sessions (offline file:// mode)
    try {
      var cached = localStorage.getItem(STORAGE_KEY);
      if (cached) {
        var parsed = JSON.parse(cached);
        if (parsed && Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
          var normalized = parsed.sessions.map(function (s) { return DM.normalizeSession(s, Boolean(s.isLive)); });
          setLocalSessions(normalized, (parsed.sourceLabel || "Cache locale") + " (salvato in browser)", "local", false);
          return;
        }
      }
    } catch (_) {}

    render();
  });
})();
