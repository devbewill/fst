local ADDON_NAME, FST = ...
_G.ForeverSessionTracker = FST

FST.version = "1.5.0"
FST._isReloading = false
FST.session = nil
FST.activeDungeonIndex = nil
FST.lastZoneEnterTime = nil
FST.listeners = {}

-- Quante sessioni concluse restano nelle SavedVariables.
-- Lo storico vive su git + dashboard: in gioco serve solo la sessione corrente,
-- più una piccola coda per le sessioni che il sync non ha ancora confermato.
FST.MAX_ARCHIVED_SESSIONS = 5

-- ---------------------------------------------------------------------------
-- Secret-value & cross-version API safety helpers (WoW Forever / 12.0+ / 16001)
-- ---------------------------------------------------------------------------

-- Prezzo di vendita al vendor di un oggetto, in rame. Nil se il client non ha
-- ancora in cache la voce (capita al primo avvio): il chiamante lascia il campo
-- vuoto invece di salvare uno zero che sembrerebbe "vale niente".
function FST.GetItemSellPrice(itemLink, itemID)
    -- Gli argomenti possono arrivare da API che restituiscono valori secret:
    -- si passano da SafeValue prima di confrontarli o concatenarli.
    itemLink = FST.SafeValue(itemLink)
    itemID = FST.SafeValue(itemID)
    local link = itemLink
    if (not link or link == "") and itemID then
        link = "item:" .. tostring(itemID)
    end
    if not link then
        return nil
    end
    -- Preferisce il globale storico; su un motore che lo rimuove usa C_Item.
    local getter = GetItemInfo
    if type(getter) ~= "function" and C_Item and type(C_Item.GetItemInfo) == "function" then
        getter = C_Item.GetItemInfo
    end
    if type(getter) ~= "function" then
        return nil
    end
    -- SafeCall tronca a 10 valori: sellPrice è l'11°, quindi pcall diretto.
    local ok, name, _, _, _, _, _, _, _, _, _, sellPrice = pcall(getter, link)
    if not ok then
        return nil
    end
    name = FST.SafeValue(name)
    if not name then
        return nil
    end
    sellPrice = FST.SafeValue(sellPrice)
    if type(sellPrice) ~= "number" then
        return nil
    end
    return sellPrice
end

function FST.SafeValue(val)
    if val == nil then
        return nil
    end
    if issecretvalue and issecretvalue(val) then
        if canaccessvalue and canaccessvalue(val) then
            return val
        end
        return nil
    end
    return val
end

function FST.SafeCall(fn, ...)
    if type(fn) ~= "function" then
        return nil
    end
    local ok, a, b, c, d, e, f, g, h, i, j = pcall(fn, ...)
    if not ok then
        return nil
    end
    return FST.SafeValue(a), FST.SafeValue(b), FST.SafeValue(c), FST.SafeValue(d),
           FST.SafeValue(e), FST.SafeValue(f), FST.SafeValue(g), FST.SafeValue(h),
           FST.SafeValue(i), FST.SafeValue(j)
end

function FST.ExtractNpcID(guid)
    guid = FST.SafeValue(guid)
    if type(guid) ~= "string" then
        return nil
    end
    local unitType, _, _, _, _, npcID = strsplit("-", guid)
    if unitType == "Creature" or unitType == "Vehicle" then
        return tonumber(npcID)
    end
    return nil
end

function FST.IsNpcGUID(guid)
    guid = FST.SafeValue(guid)
    if type(guid) ~= "string" then
        return false
    end
    local unitType = strsplit("-", guid)
    return unitType == "Creature" or unitType == "Vehicle"
end

function FST.GetPlayerFullName()
    local name = FST.SafeCall(UnitName, "player")
    if not name or name == "" then
        name = "Sconosciuto"
    end
    local realm = FST.SafeCall(GetRealmName)
    if not realm or realm == "" then
        realm = "WoW Forever"
    end
    return name, realm, name .. "-" .. realm
end

function FST.GetPlayerZoneInfo()
    local zone = FST.SafeValue(GetRealZoneText and GetRealZoneText())
    if not zone or zone == "" then
        zone = FST.SafeValue(GetZoneText and GetZoneText())
    end
    local subZone = FST.SafeValue(GetSubZoneText and GetSubZoneText()) or ""
    local mapID = nil
    if C_Map and C_Map.GetBestMapForUnit then
        mapID = FST.SafeCall(C_Map.GetBestMapForUnit, "player")
        if (not zone or zone == "") and mapID and C_Map.GetMapInfo then
            local mapInfo = FST.SafeCall(C_Map.GetMapInfo, mapID)
            if type(mapInfo) == "table" and mapInfo.name then
                zone = mapInfo.name
            end
        end
    end
    if not zone or zone == "" then
        zone = "Zona Sconosciuta"
    end
    return zone, subZone, mapID
end

function FST.GetPlayerInstanceInfo()
    if not GetInstanceInfo then
        return nil, "none", 0, "", 0, 0
    end
    local name, instanceType, difficultyID, difficultyName, maxPlayers, _, _, instanceID = FST.SafeCall(GetInstanceInfo)
    return name, instanceType or "none", difficultyID or 0, difficultyName or "", maxPlayers or 0, instanceID or 0
end

-- ---------------------------------------------------------------------------
-- Formatting helpers
-- ---------------------------------------------------------------------------

function FST.FormatDuration(seconds)
    seconds = math.max(0, math.floor(tonumber(seconds) or 0))
    local hrs = math.floor(seconds / 3600)
    local mins = math.floor((seconds % 3600) / 60)
    local secs = seconds % 60
    if hrs > 0 then
        return string.format("%02d:%02d:%02d", hrs, mins, secs)
    end
    return string.format("%02d:%02d", mins, secs)
end

function FST.FormatMoney(copper, showSign)
    copper = tonumber(copper) or 0
    local sign = ""
    if showSign then
        if copper > 0 then
            sign = "|cff4ade80+|r"
        elseif copper < 0 then
            sign = "|cfff87171-|r"
        end
    elseif copper < 0 then
        sign = "-"
    end

    local absCopper = math.abs(math.floor(copper))
    local g = math.floor(absCopper / 10000)
    local s = math.floor((absCopper % 10000) / 100)
    local c = absCopper % 100

    local parts = {}
    if g > 0 then
        table.insert(parts, string.format("%d|cffffd700g|r", g))
    end
    if s > 0 or g > 0 then
        table.insert(parts, string.format("%d|cffc7c7cfs|r", s))
    end
    table.insert(parts, string.format("%d|cffeda55fc|r", c))

    return sign .. table.concat(parts, " ")
end

local QUALITY_HEX = {
    [0] = "9d9d9d",
    [1] = "ffffff",
    [2] = "1eff00",
    [3] = "0070dd",
    [4] = "a335ee",
    [5] = "ff8000",
    [6] = "e6cc80",
    [7] = "00ccff",
}

function FST.GetQualityColorHex(quality)
    return QUALITY_HEX[quality or 1] or "ffffff"
end

function FST.ColorByQuality(text, quality)
    return string.format("|cff%s%s|r", FST.GetQualityColorHex(quality), tostring(text or ""))
end

-- ---------------------------------------------------------------------------
-- Professioni e materiali (skill line + classe dell'oggetto)
-- ---------------------------------------------------------------------------

-- Classe/sottoclasse dell'oggetto (7 = Trade Goods; 9 erbe, 7 minerali, 6 pelli…).
-- Serve a classificare "quello che raccolgo" senza liste di oggetti scritte a mano.
function FST.GetItemClassInfo(itemID, itemLink)
    local classID, subclassID = nil, nil
    if type(itemID) == "number" and C_Item and type(C_Item.GetItemInfoInstant) == "function" then
        local ok, _, _itemType, _itemSubType, _, _, c, s = pcall(C_Item.GetItemInfoInstant, itemID)
        if ok then
            classID = tonumber(FST.SafeValue(c))
            subclassID = tonumber(FST.SafeValue(s))
        end
    end
    if not classID and itemLink then
        local getter = (C_Item and C_Item.GetItemInfo) or GetItemInfo
        if type(getter) == "function" then
            local ok, c, s = pcall(function()
                local name, link, quality, iLevel, reqLevel, iType, iSubType, stackCount,
                      equipLoc, texture, sellPrice, classID_, subclassID_ = getter(itemLink)
                return classID_, subclassID_
            end)
            if ok then
                classID = tonumber(FST.SafeValue(c)) or classID
                subclassID = tonumber(FST.SafeValue(s)) or subclassID
            end
        end
    end
    return classID, subclassID
end

-- Fotografia delle skill line: professioni primarie (via GetProfessions, quando c'è)
-- più tutte le altre skill line (secondarie comprese). Nessuna distinzione qui:
-- il dashboard classifica per id/nome, così l'addon non deve conoscere le lingue.
function FST.GetSkillSnapshot()
    local snapshot = {}

    local function add(name, rank, maxRank, id)
        name = FST.SafeValue(name)
        if type(name) ~= "string" or name == "" then
            return
        end
        rank = tonumber(FST.SafeValue(rank)) or 0
        maxRank = tonumber(FST.SafeValue(maxRank)) or 0
        id = tonumber(FST.SafeValue(id))
        local key = id and ("skill:" .. id) or ("name:" .. name)
        if snapshot[key] then
            return
        end
        snapshot[key] = { name = name, id = id, rank = rank, max = maxRank }
    end

    if type(GetProfessions) == "function" and type(GetProfessionInfo) == "function" then
        local indices = { FST.SafeCall(GetProfessions) }
        for i = 1, 7 do
            local idx = indices[i]
            if type(idx) == "number" then
                local name, _icon, rank, maxRank, _numSpells, _offset, skillLine =
                    FST.SafeCall(GetProfessionInfo, idx)
                add(name, rank, maxRank, skillLine)
            end
        end
    end

    local num = tonumber(FST.SafeCall(GetNumSkillLines)) or 0
    for i = 1, num do
        local name, isHeader, rank, _temp, _mod, maxRank, _abandonable, skillID =
            FST.SafeCall(GetSkillLineInfo, i)
        if not isHeader then
            add(name, rank, maxRank, skillID)
        end
    end

    return snapshot
end

-- Continenti: il client li segnala come zona quando si attraversa il confine di
-- una mappa grande ("Eastern Kingdoms", "Kalimdor"). Non servono nel tracciamento:
-- il mapID cambia da client a client (qui 1415 invece di 13), quindi si guarda il
-- mapType di C_Map quando c'è, con una lista di nomi come riserva.
local CONTINENT_NAMES = {
    ["eastern kingdoms"] = true, ["kalimdor"] = true, ["azeroth"] = true,
    ["regni orientali"] = true, ["regni dell'est"] = true,
    ["northrend"] = true, ["outland"] = true, ["pandaria"] = true,
    ["broken isles"] = true, ["zandalar"] = true, ["kul tiras"] = true,
    ["dragon isles"] = true, ["khaz algar"] = true, ["cosmic"] = true,
}

function FST.IsContinentZone(mapID, zoneName)
    if zoneName then
        local key = tostring(zoneName):lower()
        if CONTINENT_NAMES[key] then
            return true
        end
    end
    if mapID and C_Map and type(C_Map.GetMapInfo) == "function" then
        local info = FST.SafeCall(C_Map.GetMapInfo, mapID)
        if type(info) == "table" and tonumber(info.mapType) == 2 then
            return true
        end
    end
    return false
end

-- Aggiorna la sessione con i livelli correnti: rankStart = primo valore visto,
-- rankEnd = ultimo (il delta racconta quanto hai salito durante la sessione).
function FST.RefreshSkills()
    local session = FST.session
    if not session then
        return
    end
    if type(session.skills) ~= "table" then
        session.skills = {}
    end
    local snapshot = FST.GetSkillSnapshot()
    for key, info in pairs(snapshot) do
        local entry = session.skills[key]
        if not entry then
            session.skills[key] = {
                name = info.name,
                id = info.id,
                rankStart = info.rank,
                rankEnd = info.rank,
                max = info.max,
            }
        else
            entry.rankEnd = info.rank
            if info.max and info.max > 0 then
                entry.max = info.max
            end
            if not entry.name and info.name then
                entry.name = info.name
            end
        end
    end
    FST.NotifyChanged()
end

-- ---------------------------------------------------------------------------
-- Observer notification for live Overlay refresh
-- ---------------------------------------------------------------------------

function FST.RegisterListener(callback)
    if type(callback) == "function" then
        table.insert(FST.listeners, callback)
    end
end

function FST.NotifyChanged()
    for _, cb in ipairs(FST.listeners) do
        pcall(cb)
    end
end

-- ---------------------------------------------------------------------------
-- SavedVariables & Session Lifecycle
-- ---------------------------------------------------------------------------

local function EnsureDB()
    if type(ForeverSessionTrackerDB) ~= "table" then
        ForeverSessionTrackerDB = {}
    end
    if type(ForeverSessionTrackerDB.version) ~= "number" then
        ForeverSessionTrackerDB.version = 1
    end
    if type(ForeverSessionTrackerDB.sessions) ~= "table" then
        ForeverSessionTrackerDB.sessions = {}
    end
end

local function CreateNewSession()
    local now = time()
    local charName, realm, fullName = FST.GetPlayerFullName()
    local classLocalized, classFile = FST.SafeCall(UnitClass, "player")
    local level = FST.SafeCall(UnitLevel, "player") or 1
    local faction = FST.SafeCall(UnitFactionGroup, "player") or ""
    local money = FST.SafeCall(GetMoney) or 0
    local zone = FST.GetPlayerZoneInfo()

    local session = {
        id = string.format("%s-%d", fullName, now),
        character = {
            name = charName,
            realm = realm,
            fullName = fullName,
            class = classFile or "UNKNOWN",
            classLocalized = classLocalized or "Sconosciuto",
            levelStart = level,
            levelEnd = level,
            faction = faction,
        },
        startTime = now,
        endTime = nil,
        lastUpdateTime = now,
        duration = 0,
        goldStart = money,
        goldEnd = money,
        moneyIn = 0,
        moneyOut = 0,
        currentZone = zone,
        zonesOrder = {},
        zones = {},
        quests = {
            accepted = {},
            completed = {},
        },
        dungeons = {},
        skills = {},
        gathering = {},
        totals = {
            kills = 0,
            drops = 0,
            questsAccepted = 0,
            questsCompleted = 0,
            dungeons = 0,
        },
    }

    return session
end

-- Both PLAYER_MONEY and periodic snapshots may see the same balance.
function FST.UpdateMoney(session, money)
    if type(money) ~= "number" then return end
    local delta = money - (session.goldEnd or money)
    if session.moneyIn ~= nil and session.moneyOut ~= nil then
        session.moneyIn = session.moneyIn + math.max(delta, 0)
        session.moneyOut = session.moneyOut + math.max(-delta, 0)
    end
    session.goldEnd = money
end

function FST.FlushTimeAccumulators(now, isLogout)
    local session = FST.session
    if not session then
        return
    end
    now = now or time()

    -- Flush current zone duration
    if FST.lastZoneEnterTime and session.currentZone and session.zones[session.currentZone] then
        local elapsed = math.max(0, now - FST.lastZoneEnterTime)
        if elapsed > 0 then
            session.zones[session.currentZone].timeSpent = (session.zones[session.currentZone].timeSpent or 0) + elapsed
            FST.lastZoneEnterTime = now
        end
    end

    -- Flush active dungeon duration
    if FST.activeDungeonIndex and session.dungeons[FST.activeDungeonIndex] then
        local dg = session.dungeons[FST.activeDungeonIndex]
        if not dg.endTime then
            dg.duration = math.max(0, now - dg.startTime)
        end
    end

    session.lastUpdateTime = now
    session.duration = math.max(0, now - session.startTime)

    -- Do not read GetMoney()/UnitLevel() during PLAYER_LOGOUT because WoW returns 0 while unloading the player
    if not isLogout then
        local money = FST.SafeCall(GetMoney)
        if money ~= nil then
            FST.UpdateMoney(session, money)
        end
        local lvl = FST.SafeCall(UnitLevel, "player")
        if lvl and lvl > 0 then
            session.character.levelEnd = lvl
        end
    end
end

local function ArchiveSession(session, endTimestamp)
    if not session then
        return
    end
    local endT = endTimestamp or session.lastUpdateTime or time()
    session.endTime = endT
    session.duration = math.max(0, endT - (session.startTime or endT))

    -- Close any open dungeon record cleanly
    if type(session.dungeons) == "table" then
        for _, dg in ipairs(session.dungeons) do
            if not dg.endTime then
                dg.endTime = endT
                dg.duration = math.max(0, endT - (dg.startTime or endT))
            end
        end
    end

    table.insert(ForeverSessionTrackerDB.sessions, session)

    -- Coda limitata: se il sync non è mai passato (PC spento, push fallito,
    -- watcher fermo) il contatore `droppedSessions` dice quante sessioni sono
    -- state scartate senza essere salvate — si legge con /fst diag.
    while #ForeverSessionTrackerDB.sessions > (FST.MAX_ARCHIVED_SESSIONS or 5) do
        table.remove(ForeverSessionTrackerDB.sessions, 1)
        ForeverSessionTrackerDB.droppedSessions = (ForeverSessionTrackerDB.droppedSessions or 0) + 1
    end
end

function FST.InitSession(isInitialLogin, isReloadingUi)
    EnsureDB()

    if FST.session then
        -- Already initialized during this Lua state
        return
    end

    local _, _, fullName = FST.GetPlayerFullName()
    local existing = ForeverSessionTrackerDB.activeSession

    -- Recover session across /reload or /console reloadui
    if isReloadingUi then
        if existing and existing.character and existing.character.fullName == fullName then
            FST.session = existing
            FST.session.endTime = nil
            FST.lastZoneEnterTime = time()
            -- Restore activeDungeonIndex if a dungeon was open
            for i = #FST.session.dungeons, 1, -1 do
                if not FST.session.dungeons[i].endTime then
                    FST.activeDungeonIndex = i
                    break
                end
            end
            return
        elseif #ForeverSessionTrackerDB.sessions > 0 then
            local last = ForeverSessionTrackerDB.sessions[#ForeverSessionTrackerDB.sessions]
            if last.character and last.character.fullName == fullName and last.endTime and (time() - last.endTime) <= 15 then
                table.remove(ForeverSessionTrackerDB.sessions)
                last.endTime = nil
                FST.session = last
                ForeverSessionTrackerDB.activeSession = last
                FST.lastZoneEnterTime = time()
                return
            end
        end
    end

    -- Archive any leftover unclosed session from a crash or previous character
    if existing then
        ArchiveSession(existing, existing.lastUpdateTime or time())
        ForeverSessionTrackerDB.activeSession = nil
    end

    FST.session = CreateNewSession()
    ForeverSessionTrackerDB.activeSession = FST.session
    FST.lastZoneEnterTime = time()
    FST.activeDungeonIndex = nil
end

function FST.FinalizeOnLogout()
    if not FST.session then
        return
    end
    local now = time()
    FST.FlushTimeAccumulators(now, true)

    if FST._isReloading then
        -- Keep activeSession so next PLAYER_ENTERING_WORLD resumes seamlessly
        ForeverSessionTrackerDB.activeSession = FST.session
    else
        ArchiveSession(FST.session, now)
        ForeverSessionTrackerDB.activeSession = nil
    end
end

-- Hook reload functions so /reload preserves the active session seamlessly
if type(ReloadUI) == "function" then
    pcall(hooksecurefunc, "ReloadUI", function()
        FST._isReloading = true
    end)
end
if C_UI and type(C_UI.Reload) == "function" then
    pcall(hooksecurefunc, C_UI, "Reload", function()
        FST._isReloading = true
    end)
end
