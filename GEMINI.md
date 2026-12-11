# Project Context: Forever Session Tracker (`wow-addons`)

## Target Game Client & Paths
- **World of Warcraft: Forever** (`1.60.x`, `## Interface: 16001, 16002`, `## AllowLoadGameType: standard, camelot`).
- **Install directory**: `/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_`
  - AddOns folder: `/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns/ForeverSessionTracker`
  - SavedVariables path pattern: `/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/WTF/Account/<ACCOUNT>/SavedVariables/ForeverSessionTracker.lua`
- Runs on the modern Retail/Mainline UI engine (`BackdropTemplateMixin`, `C_QuestLog`, `C_Map`, `C_Secrets` / Secret Values).
- **Important**: Always guard combat log, unit, quest, and loot values with `FST.SafeValue` / `FST.SafeCall` (`issecretvalue`, `canaccessvalue`, `pcall`) so restricted instance values never throw Lua errors. **Never** register `COMBAT_LOG_EVENT_UNFILTERED` — in WoW Forever 1.60.x / 12.0 it is restricted to Blizzard UI only and triggers `ADDON_ACTION_BLOCKED` on login. Avoid `tinsert` or deprecated Classic globals; use standard Lua `table.insert` and `C_*` APIs with safe fallbacks.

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

## Active Local Machine Setup
- **Git remote**: `git@github.com:devbewill/fst.git` (branch `main`, deployed on Vercel)
- **Vercel Project ID**: `prj_epWpOLayTRcP4Nk0psVOxLQBpPpZ`
- **WoW AddOns symlink**: `/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns/ForeverSessionTracker` -> `/home/ste/code/wow-addons/ForeverSessionTracker`
- **Monitored SavedVariables file**: `/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/WTF/Account/SEDPRC/SavedVariables/ForeverSessionTracker.lua`
- **Local config (gitignored)**: `/home/ste/code/wow-addons/scripts/sync.config.json`
- **Systemd user units (auto-start on login)**:
  - `~/.config/systemd/user/fst-sync.path` (enabled & active)
  - `~/.config/systemd/user/fst-sync.service`
- **Logs & lockfile**:
  - `~/.local/state/forever-session-tracker/sync.log`
  - `/tmp/forever-session-tracker-sync.lock`

## Complete Uninstall / Cleanup Procedure
To remove every trace of the automation, logs, WoW addon link, and SavedVariables:

1. **Stop & remove the systemd user watcher**:
   ```bash
   npm run uninstall:auto
   # (equivalent to:)
   systemctl --user disable --now fst-sync.path 2>/dev/null || true
   systemctl --user stop fst-sync.service 2>/dev/null || true
   rm -f ~/.config/systemd/user/fst-sync.path ~/.config/systemd/user/fst-sync.service
   systemctl --user daemon-reload
   ```
2. **Remove logs, lockfile, and local sync config**:
   ```bash
   rm -rf ~/.local/state/forever-session-tracker /tmp/forever-session-tracker-sync.lock
   rm -f /home/ste/code/wow-addons/scripts/sync.config.json
   ```
3. **Remove the WoW Forever addon symlink (and optionally SavedVariables)**:
   ```bash
   rm -f "/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns/ForeverSessionTracker"
   # Optional: also delete WoW SavedVariables data
   rm -f "/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/WTF/Account/SEDPRC/SavedVariables/ForeverSessionTracker.lua"*
   ```
4. **Optional: remove local repo, GitHub repo, and Vercel project**:
   - Delete `/home/ste/code/wow-addons` locally
   - Delete `devbewill/fst` on GitHub and the linked project on Vercel
