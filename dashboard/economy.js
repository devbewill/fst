(function (root) {
  "use strict";

  function quote(item, price, scenario) {
    const vendor = Number.isFinite(item.vendor) && item.vendor >= 0 ? item.vendor : null;
    const market = Number.isFinite(price?.mkt) && price.mkt > 0 ? price.mkt : null;
    const auction = market * (1 - scenario.fee / 100) * scenario.sold / 100;
    return {
      vendor, market, gross: Math.max(market || 0, vendor || 0),
      estimate: Math.max(auction, vendor || 0),
      route: auction > (vendor || 0) ? "Asta" : vendor > 0 ? "Mercante" : "—",
      trend: price?.samples >= 3 && price.priorMean > 0 && market
        ? Math.round((market / price.priorMean - 1) * 100) : null,
    };
  }

  function analyze(records, sessions, lookup, scenario) {
    const selected = new Set(sessions.map(s => s.id));
    const zones = new Map(), items = new Map(), mobs = new Map();
    let nodes = 0, nodeUnits = 0, nodeKnown = 0;
    for (const record of records) {
      if (!selected.has(record.id)) continue;
      for (const g of record.nodes || []) {
        const q = quote(g, lookup(g.itemID), scenario);
        nodeUnits += g.fromObject;
        if (q.vendor != null || q.market != null) nodeKnown += g.fromObject;
        nodes += g.fromObject * q.estimate;
      }
      for (const z of record.zones) {
        if (!zones.has(z.name)) zones.set(z.name, { name: z.name, seconds: 0, value: 0, units: 0, known: 0, runs: 0 });
        const zone = zones.get(z.name);
        zone.seconds += z.seconds || 0;
        zone.runs++;
        for (const m of z.mobs) {
          const key = JSON.stringify([z.name, m.name]);
          if (!mobs.has(key)) mobs.set(key, { name: m.name, zone: z.name, kills: 0, units: 0,
            value: 0, direct: 0, inferred: 0, known: 0, runs: 0, largest: 0 });
          const mob = mobs.get(key);
          mob.kills += m.kills;
          mob.runs++;
          for (const d of m.drops) {
            const id = d.itemID || d.itemName;
            if (!items.has(id)) items.set(id, { ...d, totalCount: 0 });
            const item = items.get(id);
            if (item.vendor == null) item.vendor = d.vendor;
            item.totalCount += d.count;
            const q = quote(d, lookup(d.itemID), scenario);
            for (const target of [zone, mob]) {
              target.units += d.count;
              if (q.market != null || q.vendor != null) target.known += d.count;
              target.value += q.estimate * d.count;
            }
            mob.direct += d.directCount || 0;
            mob.inferred += d.inferredCount || 0;
            mob.largest = Math.max(mob.largest, q.estimate);
          }
        }
      }
    }
    const ranking = [...mobs.values()].filter(m => m.kills && m.known);
    for (const m of ranking) {
      m.perKill = m.value / m.kills;
      m.fragile = m.kills < 10 || m.runs < 2 || m.largest > m.value / 2 || m.known < m.units * 0.8;
    }
    const areas = [...zones.values()].filter(z => z.seconds > 0 && z.known);
    for (const z of areas) z.hourly = z.value * 3600 / z.seconds;
    return { items: [...items.values()], nodes, nodeUnits, nodeKnown,
      mobs: ranking.sort((a,b) => b.perKill - a.perKill),
      zones: areas.sort((a,b) => b.hourly - a.hourly) };
  }

  const api = { analyze, quote };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FSTEconomy = api;
})(globalThis);
