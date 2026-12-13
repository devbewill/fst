#!/usr/bin/env node
/**
 * Invariante del modello: normalizzare una sessione già normalizzata non deve
 * cambiare nulla. Il sync rilegge i JSON salvati e li rinormalizza, quindi un
 * normalizzatore non idempotente degrada i dati a ogni giro (è successo il
 * 13/12: fromObject/fromCreature azzerati e zones diventate ["0"]).
 *
 * Uso: node scripts/check-model.js
 */
"use strict";

const DM = require("../dashboard/data_model.js");

const raw = {
  id: "Tester-WoW Forever-1797000000",
  character: { name: "Tester", realm: "WoW Forever", fullName: "Tester-WoW Forever", levelStart: 10, levelEnd: 11 },
  startTime: 1797000000,
  endTime: 1797003600,
  duration: 3600,
  goldStart: 1000,
  goldEnd: 2500,
  zonesOrder: ["Wetlands"],
  zones: {
    Wetlands: {
      name: "Wetlands",
      subZones: { "Direforge Hill": true },
      visits: 1,
      timeSpent: 3600,
      killsTotal: 3,
      mobs: {
        "Mob Test": { name: "Mob Test", npcID: 1, kills: 3, drops: { "item:2592": { itemID: 2592, itemName: "Wool Cloth", quality: 1, count: 4, vendorPrice: 12 } } },
      },
    },
  },
  quests: { accepted: [], completed: [] },
  dungeons: [],
  skills: { "skill:182": { name: "Herbalism", id: 182, rankStart: 100, rankEnd: 110, max: 225 } },
  gathering: {
    "item:3356": { itemID: 3356, itemName: "Kingsblood", quality: 1, classID: 7, subclassID: 9, count: 7, src: { object: 7 }, zones: { Wetlands: 7 }, vendorPrice: 15 },
  },
  totals: { kills: 3, drops: 4, questsAccepted: 0, questsCompleted: 0, dungeons: 0 },
};

function main() {
  const once = DM.normalizeSession(raw, false);
  const twice = DM.normalizeSession(once, false);
  const problems = [];

  const a = once.gathering[0] || {};
  const b = twice.gathering[0] || {};
  if (a.fromObject !== 7) problems.push(`1° passaggio: fromObject ${a.fromObject} (atteso 7)`);
  if (b.fromObject !== 7) problems.push(`2° passaggio: fromObject ${b.fromObject} (atteso 7) — normalizzatore non idempotente`);
  if (JSON.stringify(b.zones) !== JSON.stringify(["Wetlands"])) problems.push(`2° passaggio: zones ${JSON.stringify(b.zones)} (atteso ["Wetlands"])`);
  if (JSON.stringify(once.gathering) !== JSON.stringify(twice.gathering)) problems.push("gathering diverso dopo la seconda normalizzazione");
  if (a.vendor !== 15) problems.push(`1° passaggio: vendor materiale ${a.vendor} (atteso 15)`);
  if (b.vendor !== 15) problems.push(`2° passaggio: vendor materiale ${b.vendor} (atteso 15) — prezzo perso`);
  if (once.zones.Wetlands.mobs[0].drops[0].vendor !== 12) problems.push("vendor del drop non salvato");
  if (twice.zones.Wetlands.mobs[0].drops[0].vendor !== 12) problems.push("vendor del drop perso alla seconda normalizzazione");
  if (JSON.stringify(once.skills) !== JSON.stringify(twice.skills)) problems.push("skills diverse dopo la seconda normalizzazione");
  if (JSON.stringify(once.zones) !== JSON.stringify(twice.zones)) problems.push("zones della sessione diverse dopo la seconda normalizzazione");

  if (problems.length) {
    console.log("FAIL");
    for (const p of problems) console.log("  - " + p);
    process.exit(1);
  }
  console.log("OK   normalizzazione idempotente (gathering, skills, zones)");
}

main();
