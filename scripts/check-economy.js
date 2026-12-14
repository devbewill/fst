"use strict";
const assert = require("node:assert/strict");
const model = require("../dashboard/data_model");
const econ = require("../dashboard/economy");
const scenario = { fee: 5, sold: 50 };
const sample = { id:"sample", character:{name:"Rog",fullName:"Rog-"}, goldStart:100, goldEnd:110,
  moneyIn:20, moneyOut:10, zonesOrder:["Test"], zones:{ Test:{ timeSpent:1800, mobs:{
    A:{name:"A",kills:12,drops:{ cloth:{itemID:1,itemName:"Cloth",vendorPrice:10,count:6,directCount:4,inferredCount:2} } }
  } } }, gathering:{ herb:{itemID:2,itemName:"Herb",vendorPrice:4,count:8,src:{object:2,creature:6}} } };
const s = model.normalizeSession(model.normalizeSession(sample,false),false);
assert.equal(s.character.fullName,"Rog-WoW Forever");
assert.equal(s.moneyIn-s.moneyOut,s.goldDelta);
const records = model.buildCatalog([s, {...s,id:"excluded"}]).farming;
const a = econ.analyze(records,[s],id => id===1 ? {mkt:100} : null,scenario);
assert.equal(a.zones[0].hourly,570);
assert.equal(a.nodes,8);
assert.equal(a.mobs[0].direct,4);
assert.equal(a.mobs[0].inferred,2);
assert.equal(a.mobs[0].fragile,true);
assert.equal(a.mobs[0].perKill,23.75);
assert.equal(econ.quote({vendor:55},{mkt:100},scenario).route,"Mercante");
assert.equal(econ.quote({},null,scenario).route,"—");
assert.equal(econ.quote({},{mkt:120,priorMean:100,samples:4},scenario).trend,20);
assert.equal(econ.analyze(records,[],()=>null,scenario).zones.length,0);
console.log("OK · economia, filtri, attribuzione, personaggio e movimenti");
