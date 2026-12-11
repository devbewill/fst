(function (root) {
  "use strict";

  function asArray(val) {
    if (Array.isArray(val)) return val;
    if (val && typeof val === "object") {
      return Object.keys(val)
        .sort(function (a, b) { return Number(a) - Number(b); })
        .map(function (k) { return val[k]; });
    }
    return [];
  }

  function asDict(val) {
    if (!val || typeof val !== "object" || Array.isArray(val)) return {};
    return val;
  }

  function makeSessionFileName(sessionId) {
    var safe = String(sessionId || "session")
      .replace(/[^A-Za-z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!safe) safe = "session";
    return safe + ".json";
  }

  function normalizeSession(raw, isLive) {
    if (!raw || typeof raw !== "object") return null;
    var charObj = asDict(raw.character);
    var startTime = Number(raw.startTime) || 0;
    var endTime = raw.endTime ? Number(raw.endTime) : null;
    var lastUpdate = Number(raw.lastUpdateTime) || endTime || startTime;
    var duration = Number(raw.duration);
    if (!duration && startTime) {
      duration = Math.max(0, (endTime || lastUpdate) - startTime);
    }

    var zonesDict = asDict(raw.zones);
    var zonesOrder = asArray(raw.zonesOrder);
    if (zonesOrder.length === 0) {
      zonesOrder = Object.keys(zonesDict);
    }

    var normalizedZones = {};
    var totalKillsFromZones = 0;
    var totalDropsFromZones = 0;

    zonesOrder.forEach(function (zName) {
      var z = asDict(zonesDict[zName]);
      var mobsRaw = z.mobs;
      var mobsList = [];

      if (Array.isArray(mobsRaw)) {
        mobsList = mobsRaw.map(function (m) {
          var dropsList = asArray(m.drops).map(function (d) {
            var count = Number(d.count) || 1;
            totalDropsFromZones += count;
            return {
              itemID: d.itemID || null,
              itemName: d.itemName || "Oggetto",
              icon: d.icon || null,
              quality: Number(d.quality != null ? d.quality : 1),
              count: count,
            };
          });
          dropsList.sort(function (a, b) {
            if (b.quality !== a.quality) return b.quality - a.quality;
            if (b.count !== a.count) return b.count - a.count;
            return a.itemName.localeCompare(b.itemName);
          });
          return {
            name: m.name || "Creatura",
            npcID: m.npcID || null,
            kills: Number(m.kills) || 0,
            drops: dropsList,
          };
        });
      } else {
        var mobsDict = asDict(mobsRaw);
        mobsList = Object.keys(mobsDict).map(function (mName) {
          var m = asDict(mobsDict[mName]);
          var dropsDict = asDict(m.drops);
          var dropsList = Object.keys(dropsDict).map(function (dKey) {
            var d = asDict(dropsDict[dKey]);
            var count = Number(d.count) || 1;
            totalDropsFromZones += count;
            return {
              itemID: d.itemID || null,
              itemName: d.itemName || "Oggetto",
              icon: d.icon || null,
              quality: Number(d.quality != null ? d.quality : 1),
              count: count,
            };
          });
          dropsList.sort(function (a, b) {
            if (b.quality !== a.quality) return b.quality - a.quality;
            if (b.count !== a.count) return b.count - a.count;
            return a.itemName.localeCompare(b.itemName);
          });
          return {
            name: m.name || mName,
            npcID: m.npcID || null,
            kills: Number(m.kills) || 0,
            drops: dropsList,
          };
        });
      }

      mobsList.sort(function (a, b) {
        if (b.kills !== a.kills) return b.kills - a.kills;
        return a.name.localeCompare(b.name);
      });

      var killsTotal = Number(z.killsTotal);
      if (isNaN(killsTotal)) {
        killsTotal = mobsList.reduce(function (acc, m) { return acc + m.kills; }, 0);
      }
      totalKillsFromZones += killsTotal;

      var subZonesList = Array.isArray(z.subZones)
        ? z.subZones.slice().sort()
        : Object.keys(asDict(z.subZones)).sort();

      normalizedZones[zName] = {
        name: z.name || zName,
        mapID: z.mapID || null,
        subZones: subZonesList,
        visits: Number(z.visits) || 1,
        timeSpent: Number(z.timeSpent) || 0,
        killsTotal: killsTotal,
        mobs: mobsList,
      };
    });

    var questsObj = asDict(raw.quests);
    var accepted = asArray(questsObj.accepted).map(function (q) {
      return {
        questID: q.questID || null,
        title: q.title || ("Quest #" + (q.questID || "?")),
        zone: q.zone || "?",
        timestamp: Number(q.timestamp) || 0,
      };
    });
    var completed = asArray(questsObj.completed).map(function (q) {
      return {
        questID: q.questID || null,
        title: q.title || ("Quest #" + (q.questID || "?")),
        zone: q.zone || "?",
        timestamp: Number(q.timestamp) || 0,
        xpReward: Number(q.xpReward) || 0,
        moneyReward: Number(q.moneyReward) || 0,
      };
    });

    var dungeons = asArray(raw.dungeons).map(function (dg) {
      var dgStart = Number(dg.startTime) || 0;
      var dgEnd = dg.endTime ? Number(dg.endTime) : null;
      var dgDur = Number(dg.duration) || (dgEnd ? Math.max(0, dgEnd - dgStart) : 0);
      return {
        name: dg.name || "Dungeon",
        instanceID: dg.instanceID || null,
        instanceType: dg.instanceType || "party",
        difficultyName: dg.difficultyName || "",
        startTime: dgStart,
        endTime: dgEnd,
        duration: dgDur,
        kills: Number(dg.kills) || 0,
        completed: Boolean(dg.completed),
        bosses: asArray(dg.bosses).map(function (b) {
          return {
            name: b.name || "Boss",
            encounterID: b.encounterID || null,
            timestamp: Number(b.timestamp) || 0,
          };
        }),
      };
    });

    var totals = asDict(raw.totals);
    var goldStart = Number(raw.goldStart) || 0;
    var goldEnd = Number(raw.goldEnd != null ? raw.goldEnd : goldStart);
    var goldDelta = goldEnd - goldStart;
    var id = raw.id || ("session-" + startTime);

    var charName = charObj.name || "Personaggio";
    var charRealm = charObj.realm || "WoW Forever";

    return {
      id: id,
      file: makeSessionFileName(id),
      isLive: Boolean(isLive != null ? isLive : raw.isLive),
      character: {
        name: charName,
        realm: charRealm,
        fullName: charObj.fullName || (charName + "-" + charRealm),
        class: charObj.class || "UNKNOWN",
        classLocalized: charObj.classLocalized || "",
        levelStart: Number(charObj.levelStart) || 1,
        levelEnd: Number(charObj.levelEnd) || 1,
        faction: charObj.faction || "",
      },
      startTime: startTime,
      endTime: endTime || lastUpdate,
      lastUpdateTime: lastUpdate,
      duration: duration,
      goldStart: goldStart,
      goldEnd: goldEnd,
      goldDelta: goldDelta,
      goldPerHour: duration > 0 ? Math.round((goldDelta / duration) * 3600) : 0,
      currentZone: raw.currentZone || (zonesOrder[zonesOrder.length - 1] || "—"),
      zonesOrder: zonesOrder,
      zones: normalizedZones,
      quests: { accepted: accepted, completed: completed },
      dungeons: dungeons,
      totals: {
        kills: Number(totals.kills != null ? totals.kills : totalKillsFromZones),
        drops: Number(totals.drops != null ? totals.drops : totalDropsFromZones),
        questsAccepted: accepted.length,
        questsCompleted: completed.length,
        dungeons: dungeons.length,
      },
    };
  }

  function buildSessionSummary(session) {
    return {
      id: session.id,
      file: session.file || makeSessionFileName(session.id),
      isLive: Boolean(session.isLive),
      character: session.character,
      startTime: session.startTime,
      endTime: session.endTime,
      duration: session.duration,
      goldStart: session.goldStart,
      goldEnd: session.goldEnd,
      goldDelta: session.goldDelta,
      goldPerHour: session.goldPerHour,
      currentZone: session.currentZone,
      zonesOrder: session.zonesOrder,
      totals: session.totals,
    };
  }

  function buildCatalog(sessions) {
    var charMap = {};
    var zoneMap = {};
    var mobMap = {};
    var itemMap = {};
    var questsList = [];
    var dungeonsList = [];

    sessions.forEach(function (s) {
      var charFull = s.character.fullName;
      if (!charMap[charFull]) {
        charMap[charFull] = {
          fullName: charFull,
          name: s.character.name,
          realm: s.character.realm,
          class: s.character.class,
          classLocalized: s.character.classLocalized,
          faction: s.character.faction,
          sessionsCount: 0,
          totalDuration: 0,
          totalGoldDelta: 0,
          totalKills: 0,
          totalDrops: 0,
          questsAccepted: 0,
          questsCompleted: 0,
          dungeonsCount: 0,
          levelMin: s.character.levelStart,
          levelMax: s.character.levelEnd,
          firstSeen: s.startTime,
          lastSeen: s.endTime || s.startTime,
        };
      }
      var ch = charMap[charFull];
      ch.sessionsCount += 1;
      ch.totalDuration += s.duration || 0;
      ch.totalGoldDelta += s.goldDelta || 0;
      ch.totalKills += s.totals.kills || 0;
      ch.totalDrops += s.totals.drops || 0;
      ch.questsAccepted += s.totals.questsAccepted || 0;
      ch.questsCompleted += s.totals.questsCompleted || 0;
      ch.dungeonsCount += s.totals.dungeons || 0;
      if (s.character.levelStart < ch.levelMin) ch.levelMin = s.character.levelStart;
      if (s.character.levelEnd > ch.levelMax) ch.levelMax = s.character.levelEnd;
      if (s.startTime && (!ch.firstSeen || s.startTime < ch.firstSeen)) ch.firstSeen = s.startTime;
      var sEnd = s.endTime || s.startTime;
      if (sEnd > ch.lastSeen) ch.lastSeen = sEnd;

      var seenZoneInSession = {};
      var seenMobInSession = {};
      var seenItemInSession = {};

      s.zonesOrder.forEach(function (zName) {
        var z = s.zones[zName];
        if (!z) return;

        if (!zoneMap[zName]) {
          zoneMap[zName] = {
            name: zName,
            mapID: z.mapID || null,
            timeSpent: 0,
            visits: 0,
            kills: 0,
            dropsCount: 0,
            sessionsCount: 0,
            subZonesSet: {},
            charsSet: {},
            mobKillsMap: {},
          };
        }
        var za = zoneMap[zName];
        if (!za.mapID && z.mapID) za.mapID = z.mapID;
        za.timeSpent += z.timeSpent || 0;
        za.visits += z.visits || 0;
        za.kills += z.killsTotal || 0;
        za.charsSet[charFull] = true;
        if (!seenZoneInSession[zName]) {
          seenZoneInSession[zName] = true;
          za.sessionsCount += 1;
        }
        (z.subZones || []).forEach(function (sz) {
          za.subZonesSet[sz] = true;
        });

        (z.mobs || []).forEach(function (m) {
          var mobName = m.name || "Creatura";
          za.mobKillsMap[mobName] = (za.mobKillsMap[mobName] || 0) + (m.kills || 0);

          if (!mobMap[mobName]) {
            mobMap[mobName] = {
              name: mobName,
              npcID: m.npcID || null,
              totalKills: 0,
              totalDrops: 0,
              sessionsCount: 0,
              zonesSet: {},
              charsSet: {},
              dropsMap: {},
            };
          }
          var ma = mobMap[mobName];
          if (!ma.npcID && m.npcID) ma.npcID = m.npcID;
          ma.totalKills += m.kills || 0;
          ma.zonesSet[zName] = true;
          ma.charsSet[charFull] = true;
          if (!seenMobInSession[mobName]) {
            seenMobInSession[mobName] = true;
            ma.sessionsCount += 1;
          }

          (m.drops || []).forEach(function (d) {
            var count = Number(d.count) || 1;
            var quality = Number(d.quality != null ? d.quality : 1);
            var itemName = d.itemName || "Oggetto";
            var itemKey = d.itemID ? ("item:" + d.itemID) : ("name:" + itemName.toLowerCase());

            za.dropsCount += count;
            ma.totalDrops += count;

            if (!ma.dropsMap[itemKey]) {
              ma.dropsMap[itemKey] = {
                key: itemKey,
                itemID: d.itemID || null,
                itemName: itemName,
                icon: d.icon || null,
                quality: quality,
                count: 0,
              };
            }
            if (!ma.dropsMap[itemKey].icon && d.icon) ma.dropsMap[itemKey].icon = d.icon;
            ma.dropsMap[itemKey].count += count;

            if (!itemMap[itemKey]) {
              itemMap[itemKey] = {
                key: itemKey,
                itemID: d.itemID || null,
                itemName: itemName,
                icon: d.icon || null,
                quality: quality,
                totalCount: 0,
                sessionsCount: 0,
                zonesSet: {},
                charsSet: {},
                sourcesMap: {},
              };
            }
            var ia = itemMap[itemKey];
            if (!ia.icon && d.icon) ia.icon = d.icon;
            if (quality > ia.quality) ia.quality = quality;
            if (!ia.itemID && d.itemID) ia.itemID = d.itemID;
            ia.totalCount += count;
            ia.zonesSet[zName] = true;
            ia.charsSet[charFull] = true;
            if (!seenItemInSession[itemKey]) {
              seenItemInSession[itemKey] = true;
              ia.sessionsCount += 1;
            }
            if (!ia.sourcesMap[mobName]) {
              ia.sourcesMap[mobName] = {
                mobName: mobName,
                npcID: m.npcID || null,
                count: 0,
              };
            }
            ia.sourcesMap[mobName].count += count;
          });
        });
      });

      (s.quests.completed || []).forEach(function (q) {
        questsList.push({
          questID: q.questID || null,
          title: q.title,
          zone: q.zone,
          status: "completed",
          timestamp: q.timestamp,
          xpReward: q.xpReward || 0,
          moneyReward: q.moneyReward || 0,
          character: charFull,
          characterName: s.character.name,
          characterClass: s.character.class,
          sessionId: s.id,
        });
      });

      (s.quests.accepted || []).forEach(function (q) {
        questsList.push({
          questID: q.questID || null,
          title: q.title,
          zone: q.zone,
          status: "accepted",
          timestamp: q.timestamp,
          xpReward: 0,
          moneyReward: 0,
          character: charFull,
          characterName: s.character.name,
          characterClass: s.character.class,
          sessionId: s.id,
        });
      });

      (s.dungeons || []).forEach(function (dg) {
        dungeonsList.push({
          name: dg.name,
          instanceID: dg.instanceID || null,
          instanceType: dg.instanceType || "party",
          difficultyName: dg.difficultyName || "",
          startTime: dg.startTime,
          endTime: dg.endTime,
          duration: dg.duration,
          kills: dg.kills,
          completed: Boolean(dg.completed),
          bossesCount: (dg.bosses || []).length,
          bosses: dg.bosses || [],
          character: charFull,
          characterName: s.character.name,
          characterClass: s.character.class,
          sessionId: s.id,
        });
      });
    });

    var characters = Object.keys(charMap).map(function (k) {
      var c = charMap[k];
      c.goldPerHour = c.totalDuration > 0 ? Math.round((c.totalGoldDelta / c.totalDuration) * 3600) : 0;
      return c;
    }).sort(function (a, b) {
      if (b.totalDuration !== a.totalDuration) return b.totalDuration - a.totalDuration;
      return a.fullName.localeCompare(b.fullName);
    });

    var zones = Object.keys(zoneMap).map(function (k) {
      var z = zoneMap[k];
      var topMobs = Object.keys(z.mobKillsMap).map(function (mName) {
        return { name: mName, kills: z.mobKillsMap[mName] };
      }).sort(function (a, b) {
        if (b.kills !== a.kills) return b.kills - a.kills;
        return a.name.localeCompare(b.name);
      }).slice(0, 6);

      return {
        name: z.name,
        mapID: z.mapID,
        timeSpent: z.timeSpent,
        visits: z.visits,
        kills: z.kills,
        killsPerHour: z.timeSpent > 0 ? Math.round((z.kills / z.timeSpent) * 36000) / 10 : 0,
        dropsCount: z.dropsCount,
        sessionsCount: z.sessionsCount,
        subZones: Object.keys(z.subZonesSet).sort(),
        characters: Object.keys(z.charsSet).sort(),
        topMobs: topMobs,
      };
    }).sort(function (a, b) {
      if (b.timeSpent !== a.timeSpent) return b.timeSpent - a.timeSpent;
      return a.name.localeCompare(b.name);
    });

    var mobs = Object.keys(mobMap).map(function (k) {
      var m = mobMap[k];
      var drops = Object.keys(m.dropsMap).map(function (dk) {
        var d = m.dropsMap[dk];
        return {
          key: d.key,
          itemID: d.itemID,
          itemName: d.itemName,
          icon: d.icon || null,
          quality: d.quality,
          count: d.count,
          dropRate: m.totalKills > 0 ? Math.round((d.count / m.totalKills) * 1000) / 10 : 0,
        };
      }).sort(function (a, b) {
        if (b.quality !== a.quality) return b.quality - a.quality;
        if (b.count !== a.count) return b.count - a.count;
        return a.itemName.localeCompare(b.itemName);
      });

      return {
        name: m.name,
        npcID: m.npcID,
        totalKills: m.totalKills,
        totalDrops: m.totalDrops,
        sessionsCount: m.sessionsCount,
        zones: Object.keys(m.zonesSet).sort(),
        characters: Object.keys(m.charsSet).sort(),
        drops: drops,
      };
    }).sort(function (a, b) {
      if (b.totalKills !== a.totalKills) return b.totalKills - a.totalKills;
      return a.name.localeCompare(b.name);
    });

    var items = Object.keys(itemMap).map(function (k) {
      var it = itemMap[k];
      var sources = Object.keys(it.sourcesMap).map(function (mobName) {
        var src = it.sourcesMap[mobName];
        var mobKills = mobMap[mobName] ? mobMap[mobName].totalKills : 0;
        return {
          mobName: src.mobName,
          npcID: src.npcID,
          count: src.count,
          mobKills: mobKills,
          dropRate: mobKills > 0 ? Math.round((src.count / mobKills) * 1000) / 10 : 0,
        };
      }).sort(function (a, b) {
        if (b.count !== a.count) return b.count - a.count;
        return a.mobName.localeCompare(b.mobName);
      });

      var bestRate = sources.reduce(function (mx, s) { return Math.max(mx, s.dropRate); }, 0);

      return {
        key: it.key,
        itemID: it.itemID,
        itemName: it.itemName,
        icon: it.icon || null,
        quality: it.quality,
        totalCount: it.totalCount,
        bestDropRate: bestRate,
        sessionsCount: it.sessionsCount,
        zones: Object.keys(it.zonesSet).sort(),
        characters: Object.keys(it.charsSet).sort(),
        sources: sources,
      };
    }).sort(function (a, b) {
      if (b.quality !== a.quality) return b.quality - a.quality;
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      return a.itemName.localeCompare(b.itemName);
    });

    questsList.sort(function (a, b) {
      if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
      return a.title.localeCompare(b.title);
    });

    dungeonsList.sort(function (a, b) {
      if (b.startTime !== a.startTime) return b.startTime - a.startTime;
      return a.name.localeCompare(b.name);
    });

    return {
      schemaVersion: 1,
      characters: characters,
      zones: zones,
      mobs: mobs,
      items: items,
      quests: questsList,
      dungeons: dungeonsList,
    };
  }

  function buildManifest(sessions, catalog, meta) {
    var m = meta || {};
    var totalDuration = 0;
    var totalGoldDelta = 0;
    var totalKills = 0;
    var totalDrops = 0;
    var totalQAcc = 0;
    var totalQComp = 0;
    var totalDungeons = 0;

    sessions.forEach(function (s) {
      totalDuration += s.duration || 0;
      totalGoldDelta += s.goldDelta || 0;
      totalKills += s.totals.kills || 0;
      totalDrops += s.totals.drops || 0;
      totalQAcc += s.totals.questsAccepted || 0;
      totalQComp += s.totals.questsCompleted || 0;
      totalDungeons += s.totals.dungeons || 0;
    });

    return {
      schemaVersion: 1,
      updatedAt: m.updatedAt || null,
      contentHash: m.contentHash || null,
      totals: {
        sessions: sessions.length,
        characters: catalog.characters.length,
        duration: totalDuration,
        goldDelta: totalGoldDelta,
        goldPerHour: totalDuration > 0 ? Math.round((totalGoldDelta / totalDuration) * 3600) : 0,
        zones: catalog.zones.length,
        mobs: catalog.mobs.length,
        items: catalog.items.length,
        kills: totalKills,
        drops: totalDrops,
        questsAccepted: totalQAcc,
        questsCompleted: totalQComp,
        dungeons: totalDungeons,
      },
      characters: catalog.characters.map(function (c) { return c.fullName; }),
      sessions: sessions.map(buildSessionSummary),
    };
  }

  function matchesCharFilter(entryChars, charFilter) {
    if (!charFilter || charFilter === "ALL") return true;
    var needle = String(charFilter).toLowerCase();
    if (typeof entryChars === "string") {
      return entryChars.toLowerCase() === needle || entryChars.toLowerCase().indexOf(needle) !== -1;
    }
    if (Array.isArray(entryChars)) {
      return entryChars.some(function (c) {
        var lc = String(c).toLowerCase();
        return lc === needle || lc.indexOf(needle) !== -1;
      });
    }
    return false;
  }

  function matchesZoneFilter(entryZones, zoneFilter) {
    if (!zoneFilter || zoneFilter === "ALL") return true;
    var needle = String(zoneFilter).toLowerCase();
    if (typeof entryZones === "string") {
      return entryZones.toLowerCase().indexOf(needle) !== -1;
    }
    if (Array.isArray(entryZones)) {
      return entryZones.some(function (z) {
        return String(z).toLowerCase().indexOf(needle) !== -1;
      });
    }
    return false;
  }

  function queryCatalog(catalog, manifest, params) {
    var p = params || {};
    var entity = String(p.entity || "items").toLowerCase();
    var q = String(p.q || "").trim().toLowerCase();
    var charFilter = p.character || "ALL";
    var zoneFilter = p.zone || "ALL";
    var minQuality = Number(p.minQuality || 0);
    var statusFilter = String(p.status || "ALL").toLowerCase();
    var completedFilter = p.completed != null ? String(p.completed).toLowerCase() : "all";
    var sortField = p.sort || null;
    var sortDir = String(p.dir || "desc").toLowerCase() === "asc" ? 1 : -1;

    var source = [];
    if (entity === "sessions") {
      source = (manifest && manifest.sessions) ? manifest.sessions.slice() : [];
    } else if (catalog && Array.isArray(catalog[entity])) {
      source = catalog[entity].slice();
    } else {
      return { entity: entity, total: 0, count: 0, items: [] };
    }

    var filtered = source.filter(function (row) {
      if (entity === "items") {
        if (row.quality < minQuality) return false;
        if (!matchesCharFilter(row.characters, charFilter)) return false;
        if (!matchesZoneFilter(row.zones, zoneFilter)) return false;
        if (q) {
          var hitItem = row.itemName.toLowerCase().indexOf(q) !== -1 ||
            (row.zones || []).some(function (z) { return z.toLowerCase().indexOf(q) !== -1; }) ||
            (row.sources || []).some(function (s) { return s.mobName.toLowerCase().indexOf(q) !== -1; });
          if (!hitItem) return false;
        }
        return true;
      }

      if (entity === "mobs") {
        if (!matchesCharFilter(row.characters, charFilter)) return false;
        if (!matchesZoneFilter(row.zones, zoneFilter)) return false;
        if (minQuality > 0) {
          var hasQual = (row.drops || []).some(function (d) { return d.quality >= minQuality; });
          if (!hasQual) return false;
        }
        if (q) {
          var hitMob = row.name.toLowerCase().indexOf(q) !== -1 ||
            (row.zones || []).some(function (z) { return z.toLowerCase().indexOf(q) !== -1; }) ||
            (row.drops || []).some(function (d) { return d.itemName.toLowerCase().indexOf(q) !== -1; });
          if (!hitMob) return false;
        }
        return true;
      }

      if (entity === "zones") {
        if (!matchesCharFilter(row.characters, charFilter)) return false;
        if (!matchesZoneFilter(row.name, zoneFilter)) return false;
        if (q) {
          var hitZone = row.name.toLowerCase().indexOf(q) !== -1 ||
            (row.subZones || []).some(function (sz) { return sz.toLowerCase().indexOf(q) !== -1; }) ||
            (row.topMobs || []).some(function (m) { return m.name.toLowerCase().indexOf(q) !== -1; });
          if (!hitZone) return false;
        }
        return true;
      }

      if (entity === "quests") {
        if (statusFilter !== "all" && row.status !== statusFilter) return false;
        if (!matchesCharFilter(row.character, charFilter)) return false;
        if (!matchesZoneFilter(row.zone, zoneFilter)) return false;
        if (q) {
          var hitQuest = row.title.toLowerCase().indexOf(q) !== -1 ||
            String(row.zone || "").toLowerCase().indexOf(q) !== -1 ||
            String(row.characterName || "").toLowerCase().indexOf(q) !== -1;
          if (!hitQuest) return false;
        }
        return true;
      }

      if (entity === "dungeons") {
        if (completedFilter === "true" && !row.completed) return false;
        if (completedFilter === "false" && row.completed) return false;
        if (!matchesCharFilter(row.character, charFilter)) return false;
        if (q) {
          var hitDg = row.name.toLowerCase().indexOf(q) !== -1 ||
            String(row.difficultyName || "").toLowerCase().indexOf(q) !== -1 ||
            String(row.characterName || "").toLowerCase().indexOf(q) !== -1 ||
            (row.bosses || []).some(function (b) { return String(b.name || "").toLowerCase().indexOf(q) !== -1; });
          if (!hitDg) return false;
        }
        return true;
      }

      if (entity === "characters") {
        if (!matchesCharFilter(row.fullName, charFilter)) return false;
        if (q) {
          return row.fullName.toLowerCase().indexOf(q) !== -1 ||
            String(row.classLocalized || "").toLowerCase().indexOf(q) !== -1;
        }
        return true;
      }

      if (entity === "sessions") {
        if (!matchesCharFilter(row.character && row.character.fullName, charFilter)) return false;
        if (!matchesZoneFilter(row.zonesOrder || [], zoneFilter)) return false;
        if (q) {
          var cName = row.character ? row.character.fullName : "";
          return cName.toLowerCase().indexOf(q) !== -1 ||
            (row.zonesOrder || []).some(function (z) { return z.toLowerCase().indexOf(q) !== -1; });
        }
        return true;
      }

      return true;
    });

    if (sortField) {
      filtered.sort(function (a, b) {
        var va = a[sortField];
        var vb = b[sortField];
        if (sortField === "kills" && entity === "sessions") {
          va = a.totals && a.totals.kills;
          vb = b.totals && b.totals.kills;
        }
        if (typeof va === "string" || typeof vb === "string") {
          return String(va || "").localeCompare(String(vb || "")) * sortDir;
        }
        return ((Number(va) || 0) - (Number(vb) || 0)) * sortDir;
      });
    }

    var total = filtered.length;
    var offset = Math.max(0, parseInt(p.offset, 10) || 0);
    var limit = parseInt(p.limit, 10);
    var sliced = limit > 0 ? filtered.slice(offset, offset + limit) : filtered.slice(offset);

    return {
      entity: entity,
      total: total,
      count: sliced.length,
      items: sliced,
    };
  }

  var api = {
    asArray: asArray,
    asDict: asDict,
    makeSessionFileName: makeSessionFileName,
    normalizeSession: normalizeSession,
    buildSessionSummary: buildSessionSummary,
    buildCatalog: buildCatalog,
    buildManifest: buildManifest,
    queryCatalog: queryCatalog,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.FSTDataModel = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
