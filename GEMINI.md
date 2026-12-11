# Project Context: Forever Session Tracker (`wow-addons`)

## Target Game Client & Paths
- **World of Warcraft: Forever** (`1.60.x`, `## Interface: 16001, 16002`, `## AllowLoadGameType: standard, camelot`).
- **Install directory**: `/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_`
  - AddOns folder: `/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns/ForeverSessionTracker`
  - SavedVariables path pattern: `/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/WTF/Account/<ACCOUNT>/SavedVariables/ForeverSessionTracker.lua`
- Runs on the modern Retail/Mainline UI engine (`BackdropTemplateMixin`, `C_QuestLog`, `C_Map`, `C_Secrets` / Secret Values).
- **Important**: Always guard combat log, unit, quest, and loot values with `FST.SafeValue` / `FST.SafeCall` (`issecretvalue`, `canaccessvalue`, `pcall`) so restricted instance values never throw Lua errors. Avoid `tinsert` or deprecated Classic globals; use standard Lua `table.insert` and `C_*` APIs with safe fallbacks.

## Architecture & Files
- `ForeverSessionTracker/ForeverSessionTracker.toc` — Addon manifest (`SavedVariables: ForeverSessionTrackerDB`).
- `ForeverSessionTracker/Core.lua` — DB initialization, session lifecycle (`activeSession` preserved across `/reload`, archived into `sessions` on logout), time/money accumulators, and Secret-Value safety wrappers.
- `ForeverSessionTracker/Tracker.lua` — Event listeners for zones (`ZONE_CHANGED*`), kills (`COMBAT_LOG_EVENT_UNFILTERED`, `CHAT_MSG_COMBAT_HOSTILE_DEATH`, and `GetLootSourceInfo` fallback), drops per mob/zone (`LOOT_READY`/`LOOT_OPENED`/`LOOT_CLOSED`), quests (`QUEST_ACCEPTED`, `QUEST_TURNED_IN`), gold (`GetMoney()`), and dungeons (`GetInstanceInfo()`, `BOSS_KILL`, `ENCOUNTER_END`, `LFG_COMPLETION_REWARD`).
- `ForeverSessionTracker/Overlay.lua` — In-game **read-only** overlay (no settings/reset/edit controls, hidden on login), toggled via Minimap button or `/fst`, `/session`, `/forevertracker`. Uses a recycled `FontString` line pool for 1s live updates.
- `dashboard/index.html`, `dashboard/style.css`, `dashboard/lua_parser.js`, `dashboard/data_model.js`, `dashboard/app.js` — Zero-dependency dashboard that works both hosted on Vercel (auto-loading `dashboard/data/manifest.json`, `catalog.json`, `sessions/*.json`) and offline over `file://` (drag-and-drop `.lua`). Includes a cross-session **Esplora & Query** explorer.
- `dashboard/data/` — Static modeled JSON committed to Git (`manifest.json`, `catalog.json`, `sessions/<id>.json`). No external database required.
- `scripts/sync-sessions.js`, `scripts/auto-sync.sh`, `scripts/install-automation.sh`, `scripts/uninstall-automation.sh`, `scripts/dev-server.js` — Automated ETL pipeline (`systemd --user` `.path` watcher -> Lua parse -> merge & model -> git commit & push).
- `vercel.json`, `api/query.js`, `package.json`, `.gitignore` — Vercel static + serverless `/api/query` deployment configuration.
- `README.md` — User-facing Italian documentation.

## SavedVariables Schema (`ForeverSessionTrackerDB`)
- `version`: `1`
- `activeSession`: current session table (persisted across `/reload`, finalized on logout)
- `sessions`: array of finalized sessions (`character`, `startTime`, `endTime`, `duration`, `goldStart`, `goldEnd`, `zonesOrder`, `zones[name].mobs[mobName].drops`, `quests.accepted`, `quests.completed`, `dungeons`, `totals`)

## Verification Commands
- Lua syntax: `luac -p ForeverSessionTracker/Core.lua ForeverSessionTracker/Tracker.lua ForeverSessionTracker/Overlay.lua` and `luajit -bl ForeverSessionTracker/*.lua`
- JS syntax: `node --check dashboard/lua_parser.js && node --check dashboard/data_model.js && node --check dashboard/app.js && node --check scripts/sync-sessions.js && node --check scripts/dev-server.js && node --check api/query.js`
- Bash syntax: `bash -n scripts/auto-sync.sh && bash -n scripts/install-automation.sh && bash -n scripts/uninstall-automation.sh`
