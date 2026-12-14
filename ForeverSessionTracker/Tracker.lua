local ADDON_NAME, FST = ...

local Tracker = CreateFrame("Frame", "ForeverSessionTrackerEventFrame")
FST.Tracker = Tracker
FST.registeredEvents = {}

-- Diagnostica transitoria (NON salvata in SavedVariables): si legge con /fst diag.
-- Serve a distinguere "l'addon non riceve gli eventi" da "li riceve e non li riconosce".
FST.stats = {
    startTime = time(),
    events = {},   -- event -> quante volte è arrivato al frame
    chat = {
        death = 0, deathMatched = 0,
        xp = 0, xpMatched = 0,
        loot = 0, lootMatched = 0,
    },
    kills = { chat = 0, loot = 0 },  -- da dove viene il credito di kill
    lootWindows = 0,
}

local playerGUID = FST.SafeCall(UnitGUID, "player")

-- Transient runtime caches (not saved to SavedVariables)
local guidNameCache = {}
local countedKillGUIDs = {}
local recentChatDeathByName = {}
local recentWindowLoot = {}
local questTitleCache = {}
local capturedLootSlots = {}
local lastKilledMob = nil
local lastCachePrune = 0
local isLeavingWorld = false

local function EscapeLuaPattern(str)
    return str:gsub("([%(%)%.%%%+%-%*%?%[%]%^%$])", "%%%1")
end

-- Build localized hostile death pattern from UNITDIESOTHER (e.g. "%s dies.")
local HOSTILE_DEATH_PATTERN = nil
if type(UNITDIESOTHER) == "string" and UNITDIESOTHER ~= "" then
    local escaped = EscapeLuaPattern(UNITDIESOTHER)
    HOSTILE_DEATH_PATTERN = "^" .. escaped:gsub("%%%%s", "(.+)") .. "$"
end

-- Build localized XP kill pattern from COMBATLOG_XPGAIN_FIRSTPERSON (e.g. "%s dies, you gain %d experience.")
local XP_KILL_PATTERN = nil
if type(COMBATLOG_XPGAIN_FIRSTPERSON) == "string" and COMBATLOG_XPGAIN_FIRSTPERSON ~= "" then
    local escaped = EscapeLuaPattern(COMBATLOG_XPGAIN_FIRSTPERSON)
    -- Match prefix up to the first %d (covers bonus/rested/group suffixes too)
    local pat = escaped:gsub("%%%%s", "(.+)"):gsub("%%%%d", "%%d+")
    XP_KILL_PATTERN = "^" .. pat
end

-- Build localized self-loot patterns (actual loot only, excludes crafted/pushed/quest items)
local LOOT_SELF_PATTERNS = {}
local function AddLootPattern(globalFmt, hasQty)
    if type(globalFmt) == "string" and globalFmt ~= "" then
        local escaped = EscapeLuaPattern(globalFmt)
        local pat = escaped:gsub("%%%%s", "(.+)"):gsub("%%%%d", "(%%d+)")
        table.insert(LOOT_SELF_PATTERNS, { pattern = "^" .. pat .. "$", hasQty = hasQty })
    end
end
AddLootPattern(LOOT_ITEM_SELF_MULTIPLE, true)
AddLootPattern(LOOT_ITEM_SELF, false)

local function PruneCaches(now)
    if (now - lastCachePrune) < 60 then
        return
    end
    lastCachePrune = now
    for guid, info in pairs(guidNameCache) do
        if (now - (info.time or 0)) > 600 then
            guidNameCache[guid] = nil
        end
    end
    for name, t in pairs(recentChatDeathByName) do
        if (now - t) > 10 then
            recentChatDeathByName[name] = nil
        end
    end
    for key, info in pairs(recentWindowLoot) do
        if (now - (info.time or 0)) > 10 then
            recentWindowLoot[key] = nil
        end
    end
end

local function CacheUnitGUID(unit)
    if not unit then
        return
    end
    local guid = FST.SafeCall(UnitGUID, unit)
    if not guid or not FST.IsNpcGUID(guid) then
        return
    end
    local name = FST.SafeCall(UnitName, unit)
    if name and name ~= "" then
        guidNameCache[guid] = {
            name = name,
            npcID = FST.ExtractNpcID(guid),
            time = time(),
        }
    end
end

local function ResolveMobName(guid)
    if guid and guidNameCache[guid] then
        return guidNameCache[guid].name, guidNameCache[guid].npcID
    end
    if guid then
        local targetGuid = FST.SafeCall(UnitGUID, "target")
        if targetGuid == guid then
            local tName = FST.SafeCall(UnitName, "target")
            if tName and tName ~= "" then
                local npcID = FST.ExtractNpcID(guid)
                guidNameCache[guid] = { name = tName, npcID = npcID, time = time() }
                return tName, npcID
            end
        end
        local npcID = FST.ExtractNpcID(guid)
        if npcID then
            return "Creatura #" .. tostring(npcID), npcID
        end
    end
    return "Creatura Sconosciuta", nil
end

local function ParseItemQualityFromLink(itemLink)
    if type(itemLink) ~= "string" then
        return nil
    end
    local hex = itemLink:match("|cff(%x%x%x%x%x%x)")
    if not hex then
        return nil
    end
    hex = hex:lower()
    if hex == "9d9d9d" then return 0
    elseif hex == "ffffff" then return 1
    elseif hex == "1eff00" then return 2
    elseif hex == "0070dd" then return 3
    elseif hex == "a335ee" then return 4
    elseif hex == "ff8000" then return 5
    elseif hex == "e6cc80" then return 6
    elseif hex == "00ccff" then return 7
    end
    return nil
end

-- ---------------------------------------------------------------------------
-- Zones
-- ---------------------------------------------------------------------------

local function EnsureZoneEntry(zoneName, subZone, mapID, isTransition)
    local session = FST.session
    if not session then
        return nil
    end

    -- I continenti non sono zone di gioco: ignorarli senza toccare currentZone
    -- né il timer, così il tempo resta attribuito all'ultima zona vera.
    if FST.IsContinentZone and FST.IsContinentZone(mapID, zoneName) then
        return nil
    end

    local now = time()
    if isTransition and session.currentZone and session.currentZone ~= zoneName then
        FST.FlushTimeAccumulators(now)
    end

    local entry = session.zones[zoneName]
    if not entry then
        entry = {
            name = zoneName,
            mapID = mapID,
            subZones = {},
            firstVisited = now,
            lastVisited = now,
            visits = 1,
            timeSpent = 0,
            killsTotal = 0,
            mobs = {},
        }
        session.zones[zoneName] = entry
        table.insert(session.zonesOrder, zoneName)
    else
        if isTransition and session.currentZone ~= zoneName then
            entry.visits = (entry.visits or 0) + 1
        end
        entry.lastVisited = now
        if mapID and not entry.mapID then
            entry.mapID = mapID
        end
    end

    if subZone and subZone ~= "" then
        entry.subZones[subZone] = true
    end

    if isTransition or not session.currentZone then
        -- Rientrare in un edificio genera ZONE_CHANGED_INDOORS nella stessa zona:
        -- azzerare qui il timer perdeva tutto il tempo dall'evento precedente
        -- (una sessione da 23 minuti risultava di 4).
        local sameZone = (session.currentZone == zoneName)
        session.currentZone = zoneName
        if not FST.lastZoneEnterTime or not sameZone then
            FST.lastZoneEnterTime = now
        end
    end

    return entry
end

local function OnZoneChanged()
    if not FST.session then
        return
    end
    local zoneName, subZone, mapID = FST.GetPlayerZoneInfo()
    EnsureZoneEntry(zoneName, subZone, mapID, true)
    FST.NotifyChanged()
end

function FST.EnsureCurrentZone()
    if not FST.session then
        return
    end
    local zoneName, subZone, mapID = FST.GetPlayerZoneInfo()
    EnsureZoneEntry(zoneName, subZone, mapID, false)
end

-- ---------------------------------------------------------------------------
-- Mobs & Drops per Zone
-- ---------------------------------------------------------------------------

local function RecordMobKill(mobName, guid, npcID, source)
    local session = FST.session
    if not session or not mobName or mobName == "" then
        return
    end

    source = source or "chat"

    local zoneName, subZone, mapID = FST.GetPlayerZoneInfo()
    local zoneEntry = EnsureZoneEntry(zoneName, subZone, mapID, false)
    if not zoneEntry then
        return
    end

    local mobEntry = zoneEntry.mobs[mobName]
    if not mobEntry then
        mobEntry = {
            name = mobName,
            npcID = npcID,
            kills = 0,
            drops = {},
        }
        zoneEntry.mobs[mobName] = mobEntry
    elseif npcID and not mobEntry.npcID then
        mobEntry.npcID = npcID
    end

    mobEntry.kills = (mobEntry.kills or 0) + 1
    zoneEntry.killsTotal = (zoneEntry.killsTotal or 0) + 1
    session.totals.kills = (session.totals.kills or 0) + 1
    FST.stats.kills[source] = (FST.stats.kills[source] or 0) + 1

    if FST.activeDungeonIndex and session.dungeons[FST.activeDungeonIndex] then
        local dg = session.dungeons[FST.activeDungeonIndex]
        dg.kills = (dg.kills or 0) + 1
    end

    local now = time()
    local ambiguous = lastKilledMob and now - lastKilledMob.time <= 5
        and (lastKilledMob.name ~= mobName or lastKilledMob.ambiguous)
    lastKilledMob = {
        ambiguous = ambiguous,
        zone = zoneName,
        name = mobName,
        npcID = npcID,
        guid = guid,
        time = time(),
    }

    FST.NotifyChanged()
end

local function RecordMobDrop(mobName, npcID, itemID, itemName, itemLink, quality, quantity, direct)
    local session = FST.session
    if not session or not itemName or itemName == "" then
        return
    end

    local qty = tonumber(quantity) or 1
    if qty <= 0 then
        qty = 1
    end

    local zoneName, subZone, mapID = FST.GetPlayerZoneInfo()
    local zoneEntry = EnsureZoneEntry(zoneName, subZone, mapID, false)
    if not zoneEntry then
        return
    end

    if not mobName or mobName == "" then
        return
    end
    local mobEntry = zoneEntry.mobs[mobName]
    if not mobEntry then
        mobEntry = {
            name = mobName,
            npcID = npcID,
            kills = 0,
            drops = {},
        }
        zoneEntry.mobs[mobName] = mobEntry
    end

    local dropKey = itemID and ("item:" .. tostring(itemID)) or ("name:" .. itemName)
    local dropEntry = mobEntry.drops[dropKey]
    if not dropEntry then
        dropEntry = {
            itemID = itemID,
            itemName = itemName,
            itemLink = itemLink,
            quality = quality or 1,
            count = 0,
        }
        mobEntry.drops[dropKey] = dropEntry
    else
        if itemLink and not dropEntry.itemLink then
            dropEntry.itemLink = itemLink
        end
        if quality and (not dropEntry.quality or dropEntry.quality < quality) then
            dropEntry.quality = quality
        end
    end
    if dropEntry.vendorPrice == nil then
        dropEntry.vendorPrice = FST.GetItemSellPrice(itemLink, itemID)
    end

    local key = direct and "directCount" or "inferredCount"
    dropEntry[key] = (dropEntry[key] or 0) + qty
    dropEntry.count = (dropEntry.count or 0) + qty
    session.totals.drops = (session.totals.drops or 0) + qty
end

local function GetSafeLootSources(slot)
    if type(GetLootSourceInfo) ~= "function" then
        return {}
    end
    local ok, res = pcall(function()
        return { GetLootSourceInfo(slot) }
    end)
    if not ok or type(res) ~= "table" then
        return {}
    end
    local sources = {}
    for i = 1, #res, 2 do
        local srcGUID = FST.SafeValue(res[i])
        local srcCount = FST.SafeValue(res[i + 1])
        if type(srcGUID) == "string" and srcGUID ~= "" then
            table.insert(sources, {
                guid = srcGUID,
                count = tonumber(srcCount) or 1,
            })
        end
    end
    return sources
end

local function MarkWindowLoot(itemID, itemName, qty, now)
    local key = itemID and ("item:" .. tostring(itemID)) or ("name:" .. tostring(itemName))
    local entry = recentWindowLoot[key]
    if entry and (now - (entry.time or 0)) <= 4 then
        entry.remaining = (entry.remaining or 0) + (tonumber(qty) or 1)
        entry.time = now
    else
        recentWindowLoot[key] = {
            remaining = tonumber(qty) or 1,
            time = now,
        }
    end
end

local function ConsumeWindowLoot(itemID, itemName, qty, now)
    local key = itemID and ("item:" .. tostring(itemID)) or ("name:" .. tostring(itemName))
    local entry = recentWindowLoot[key]
    if not entry or (now - (entry.time or 0)) > 4 or (entry.remaining or 0) <= 0 then
        return qty
    end
    local take = math.min(entry.remaining, qty)
    entry.remaining = entry.remaining - take
    return qty - take
end

local function ResolveFallbackMob(now)
    if not lastKilledMob or lastKilledMob.ambiguous or now - lastKilledMob.time > 5
        or lastKilledMob.zone ~= FST.GetPlayerZoneInfo() then
        return nil, nil
    end
    return lastKilledMob.name, lastKilledMob.npcID
end

local function RecordGathering(srcKind, itemID, itemName, quality, classID, subclassID, count)
    local session = FST.session
    if not session or not itemName or itemName == "" then
        return
    end
    if type(session.gathering) ~= "table" then
        session.gathering = {}
    end

    local key = itemID and ("item:" .. tostring(itemID)) or ("name:" .. tostring(itemName))
    local entry = session.gathering[key]
    if not entry then
        entry = {
            itemID = itemID,
            itemName = itemName,
            quality = quality or 1,
            classID = classID,
            subclassID = subclassID,
            count = 0,
            src = {},
            zones = {},
        }
        session.gathering[key] = entry
    end

    local qty = tonumber(count) or 1
    if qty <= 0 then qty = 1 end

    entry.count = (entry.count or 0) + qty
    if quality and (not entry.quality or entry.quality < quality) then
        entry.quality = quality
    end
    if classID and not entry.classID then entry.classID = classID end
    if subclassID and not entry.subclassID then entry.subclassID = subclassID end
    if entry.vendorPrice == nil then
        entry.vendorPrice = FST.GetItemSellPrice(nil, itemID)
    end

    local srcKey = srcKind or "none"
    entry.src[srcKey] = (entry.src[srcKey] or 0) + qty

    local zoneName = FST.GetPlayerZoneInfo()
    if zoneName then
        entry.zones[zoneName] = (entry.zones[zoneName] or 0) + qty
    end
end

local function ProcessLootWindow()
    if not FST.session or type(GetNumLootItems) ~= "function" then
        return
    end
    local numItems = FST.SafeCall(GetNumLootItems)
    if not numItems or numItems <= 0 then
        return
    end
    FST.stats.lootWindows = FST.stats.lootWindows + 1

    local itemSlotType = (Enum and Enum.LootSlotType and Enum.LootSlotType.Item) or 1
    local changed = false
    local now = time()

    for slot = 1, numItems do
        if not capturedLootSlots[slot] then
            capturedLootSlots[slot] = true
            local slotType = FST.SafeCall(GetLootSlotType, slot)
            local _, itemName, quantity, _, quality = FST.SafeCall(GetLootSlotInfo, slot)

            if slotType == itemSlotType and itemName and itemName ~= "" then
                local itemLink = FST.SafeCall(GetLootSlotLink, slot)
                local itemID = itemLink and tonumber(itemLink:match("item:(%d+)")) or nil
                local sources = GetSafeLootSources(slot)
                local totalQty = tonumber(quantity) or 1

                -- Materiali raccolti: la classe dell'oggetto dice se è erba, minerale,
                -- pelle o pesce; il tipo di sorgente dice se viene da un nodo
                -- (GameObject), da un cadavere (creature) o da niente (pesca, casse).
                local srcKind = "none"
                for _, src0 in ipairs(sources) do
                    if FST.IsNpcGUID(src0.guid) then
                        srcKind = "creature"
                        break
                    elseif type(src0.guid) == "string" and src0.guid:sub(1, 11) == "GameObject-" then
                        srcKind = "object"
                    end
                end
                local itemClassID, itemSubclassID = FST.GetItemClassInfo(itemID, itemLink)
                RecordGathering(srcKind, itemID, itemName, quality, itemClassID, itemSubclassID, totalQty)

                -- Solo il loot da cadavere è un "drop di mob". Quello dei nodi (o
                -- senza sorgente: pesca, casse) è raccolta e basta: registrarlo come
                -- drop creava il finto mob "Drop Vari", che poi compariva nelle
                -- classifiche e gonfiava il KPI dei drop.
                if srcKind == "creature" then
                    local attributedToNpc = false
                    for _, src in ipairs(sources) do
                        if FST.IsNpcGUID(src.guid) then
                            attributedToNpc = true
                            local mobName, npcID = ResolveMobName(src.guid)
                            -- Fallback kill credit if CLEU/chat missed it
                            if not countedKillGUIDs[src.guid] then
                                countedKillGUIDs[src.guid] = true
                                local recentChat = recentChatDeathByName[mobName]
                                if not recentChat or (now - recentChat) > 5 then
                                    RecordMobKill(mobName, src.guid, npcID, "loot")
                                end
                            end
                            local srcQty = src.count or totalQty
                            RecordMobDrop(mobName, npcID, itemID, itemName, itemLink, quality, srcQty, true)
                            MarkWindowLoot(itemID, itemName, srcQty, now)
                        end
                    end

                    if not attributedToNpc then
                        local fallbackName, fallbackNpcID = ResolveFallbackMob(now)
                        if fallbackName then
                            RecordMobDrop(fallbackName, fallbackNpcID, itemID, itemName, itemLink, quality, totalQty)
                            MarkWindowLoot(itemID, itemName, totalQty, now)
                        end
                    end
                else
                    -- Marca comunque la finestra: così il messaggio di chat
                    -- ("You receive loot: …") non lo registra come drop una seconda volta.
                    MarkWindowLoot(itemID, itemName, totalQty, now)
                end
                changed = true
            end
        end
    end

    if changed then
        FST.NotifyChanged()
    end
end

local function OnChatLoot(msg)
    if not FST.session then
        return
    end
    msg = FST.SafeValue(msg)
    if type(msg) ~= "string" or msg == "" then
        return
    end
    FST.stats.chat.loot = FST.stats.chat.loot + 1

    local matchedLink, matchedQty = nil, 1
    for _, def in ipairs(LOOT_SELF_PATTERNS) do
        if def.hasQty then
            local link, qty = msg:match(def.pattern)
            if link then
                matchedLink = link
                matchedQty = tonumber(qty) or 1
                break
            end
        else
            local link = msg:match(def.pattern)
            if link then
                matchedLink = link
                matchedQty = 1
                break
            end
        end
    end

    if not matchedLink then
        return
    end
    FST.stats.chat.lootMatched = FST.stats.chat.lootMatched + 1

    local itemID = tonumber(matchedLink:match("item:(%d+)"))
    local itemName = matchedLink:match("%[(.+)%]")
    if not itemName or itemName == "" then
        return
    end

    local now = time()
    local remainingQty = ConsumeWindowLoot(itemID, itemName, matchedQty, now)
    if remainingQty <= 0 then
        return
    end

    local quality = ParseItemQualityFromLink(matchedLink)
    if not quality and C_Item and C_Item.GetItemInfo then
        local _, _, q = FST.SafeCall(C_Item.GetItemInfo, matchedLink)
        quality = q
    elseif not quality and GetItemInfo then
        local _, _, q = FST.SafeCall(GetItemInfo, matchedLink)
        quality = q
    end

    local fallbackName, fallbackNpcID = ResolveFallbackMob(now)
    if not fallbackName then
        -- Nessun mob a cui attribuirlo: è raccolta (o pesca), già registrata
        -- in gathering. Meglio perdere l'attribuzione che inventare un mob.
        return
    end
    RecordMobDrop(fallbackName, fallbackNpcID, itemID, itemName, matchedLink, quality or 1, remainingQty)
    FST.NotifyChanged()
end

-- ---------------------------------------------------------------------------
-- XP Kill & Hostile Death Tracking (Blizzard-safe: no COMBAT_LOG_EVENT_UNFILTERED)
-- ---------------------------------------------------------------------------

local function RecordChatKillByName(mobName)
    if not mobName or mobName == "" then
        return
    end
    local now = time()
    PruneCaches(now)

    local recentChat = recentChatDeathByName[mobName]
    if recentChat and (now - recentChat) <= 2 then
        return
    end

    -- Match a recently cached NPC GUID if possible
    local matchedGUID, matchedNpcID = nil, nil
    for guid, info in pairs(guidNameCache) do
        if not countedKillGUIDs[guid] and info.name == mobName and (now - (info.time or 0)) <= 60 then
            matchedGUID = guid
            matchedNpcID = info.npcID
            countedKillGUIDs[guid] = true
            break
        end
    end

    recentChatDeathByName[mobName] = now
    RecordMobKill(mobName, matchedGUID, matchedNpcID, "chat")
end

local function OnChatHostileDeath(msg)
    if not FST.session then
        return
    end
    msg = FST.SafeValue(msg)
    if type(msg) ~= "string" or msg == "" then
        return
    end
    FST.stats.chat.death = FST.stats.chat.death + 1

    local mobName = nil
    if HOSTILE_DEATH_PATTERN then
        mobName = msg:match(HOSTILE_DEATH_PATTERN)
    end
    if not mobName then
        mobName = msg:match("^(.+) dies[!%.]?$") or msg:match("^(.+) muore[!%.]?$")
    end
    if mobName and mobName ~= "" then
        FST.stats.chat.deathMatched = FST.stats.chat.deathMatched + 1
        RecordChatKillByName(mobName)
    end
end

local function OnChatXpGain(msg)
    if not FST.session then
        return
    end
    msg = FST.SafeValue(msg)
    if type(msg) ~= "string" or msg == "" then
        return
    end
    FST.stats.chat.xp = FST.stats.chat.xp + 1

    local mobName = nil
    if XP_KILL_PATTERN then
        mobName = msg:match(XP_KILL_PATTERN)
    end
    if not mobName then
        mobName = msg:match("^(.+) dies,") or msg:match("^(.+) muore,")
    end
    if mobName and mobName ~= "" then
        FST.stats.chat.xpMatched = FST.stats.chat.xpMatched + 1
        RecordChatKillByName(mobName)
    end
end

-- ---------------------------------------------------------------------------
-- Quests
-- ---------------------------------------------------------------------------

local function RefreshQuestTitleCache()
    if C_QuestLog and C_QuestLog.GetNumQuestLogEntries and C_QuestLog.GetInfo then
        local numEntries = FST.SafeCall(C_QuestLog.GetNumQuestLogEntries) or 0
        for i = 1, numEntries do
            local info = FST.SafeCall(C_QuestLog.GetInfo, i)
            if type(info) == "table" and info.questID and info.title and not info.isHeader then
                questTitleCache[info.questID] = info.title
            end
        end
    elseif GetNumQuestLogEntries and GetQuestLogTitle then
        local numEntries = FST.SafeCall(GetNumQuestLogEntries) or 0
        for i = 1, numEntries do
            local title, _, _, isHeader, _, _, _, questID = FST.SafeCall(GetQuestLogTitle, i)
            if questID and title and not isHeader then
                questTitleCache[questID] = title
            end
        end
    end
end

local function ResolveQuestTitle(questID)
    if not questID then
        return "Quest Sconosciuta"
    end
    if questTitleCache[questID] then
        return questTitleCache[questID]
    end
    if C_QuestLog and C_QuestLog.GetTitleForQuestID then
        local title = FST.SafeCall(C_QuestLog.GetTitleForQuestID, questID)
        if title and title ~= "" then
            questTitleCache[questID] = title
            return title
        end
    end
    if type(QuestUtils_GetQuestName) == "function" then
        local title = FST.SafeCall(QuestUtils_GetQuestName, questID)
        if title and title ~= "" then
            questTitleCache[questID] = title
            return title
        end
    end
    RefreshQuestTitleCache()
    if questTitleCache[questID] then
        return questTitleCache[questID]
    end
    return "Quest #" .. tostring(questID)
end

local function OnQuestAccepted(arg1, arg2)
    if not FST.session then
        return
    end
    local questID = (type(arg2) == "number") and arg2 or arg1
    questID = tonumber(FST.SafeValue(questID))
    if not questID then
        return
    end

    local title = ResolveQuestTitle(questID)
    local zoneName = FST.GetPlayerZoneInfo()

    table.insert(FST.session.quests.accepted, {
        questID = questID,
        title = title,
        zone = zoneName,
        timestamp = time(),
    })
    FST.session.totals.questsAccepted = (FST.session.totals.questsAccepted or 0) + 1
    FST.NotifyChanged()
end

local function OnQuestTurnedIn(questID, xpReward, moneyReward)
    if not FST.session then
        return
    end
    questID = tonumber(FST.SafeValue(questID))
    if not questID then
        return
    end

    local title = ResolveQuestTitle(questID)
    local zoneName = FST.GetPlayerZoneInfo()

    table.insert(FST.session.quests.completed, {
        questID = questID,
        title = title,
        zone = zoneName,
        timestamp = time(),
        xpReward = tonumber(FST.SafeValue(xpReward)) or 0,
        moneyReward = tonumber(FST.SafeValue(moneyReward)) or 0,
    })
    FST.session.totals.questsCompleted = (FST.session.totals.questsCompleted or 0) + 1
    FST.NotifyChanged()
end

-- ---------------------------------------------------------------------------
-- Dungeons / Instances
-- ---------------------------------------------------------------------------

local function CheckInstanceState()
    local session = FST.session
    if not session then
        return
    end

    local name, instanceType, difficultyID, difficultyName, maxPlayers, instanceID = FST.GetPlayerInstanceInfo()
    local now = time()
    local isDungeonOrRaid = (instanceType == "party" or instanceType == "raid")

    if FST.activeDungeonIndex and session.dungeons[FST.activeDungeonIndex] then
        local dg = session.dungeons[FST.activeDungeonIndex]
        local sameInstance = isDungeonOrRaid and
            ((instanceID ~= 0 and dg.instanceID == instanceID) or (name and dg.name == name))

        if not sameInstance then
            dg.endTime = now
            dg.duration = math.max(0, now - dg.startTime)
            FST.activeDungeonIndex = nil
        end
    end

    if isDungeonOrRaid and not FST.activeDungeonIndex then
        local dgName = (name and name ~= "") and name or FST.GetPlayerZoneInfo()
        -- Reopen if corpse-running back into the same dungeon within 3 minutes
        local lastDg = session.dungeons[#session.dungeons]
        if lastDg and lastDg.endTime and (now - lastDg.endTime) <= 180 and
           ((instanceID ~= 0 and lastDg.instanceID == instanceID) or lastDg.name == dgName) then
            lastDg.endTime = nil
            FST.activeDungeonIndex = #session.dungeons
        else
            local newDg = {
                name = dgName,
                instanceID = instanceID or 0,
                instanceType = instanceType,
                difficultyID = difficultyID or 0,
                difficultyName = difficultyName or "",
                maxPlayers = maxPlayers or 5,
                startTime = now,
                endTime = nil,
                duration = 0,
                kills = 0,
                bosses = {},
                completed = false,
            }
            table.insert(session.dungeons, newDg)
            FST.activeDungeonIndex = #session.dungeons
            session.totals.dungeons = (session.totals.dungeons or 0) + 1
        end
    end

    FST.NotifyChanged()
end

local function OnBossKilled(encounterID, encounterName)
    local session = FST.session
    if not session or not FST.activeDungeonIndex then
        return
    end
    local dg = session.dungeons[FST.activeDungeonIndex]
    if not dg then
        return
    end
    encounterName = FST.SafeValue(encounterName) or ("Boss #" .. tostring(encounterID or "?"))
    table.insert(dg.bosses, {
        encounterID = tonumber(FST.SafeValue(encounterID)),
        name = encounterName,
        timestamp = time(),
    })
    FST.NotifyChanged()
end

-- ---------------------------------------------------------------------------
-- Event Dispatch (attach handler FIRST, then safely register each event)
-- ---------------------------------------------------------------------------

Tracker:SetScript("OnEvent", function(_, event, ...)
    -- Contatore per evento: la prima cosa da guardare quando i numeri non tornano.
    if type(event) == "string" then
        FST.stats.events[event] = (FST.stats.events[event] or 0) + 1
    end

    if event == "PLAYER_LOGIN" then
        playerGUID = FST.SafeCall(UnitGUID, "player")

    elseif event == "PLAYER_ENTERING_WORLD" then
        isLeavingWorld = false
        local isInitialLogin, isReloadingUi = ...
        playerGUID = FST.SafeCall(UnitGUID, "player")
        FST.InitSession(isInitialLogin, isReloadingUi)
        FST.RefreshSkills()
        RefreshQuestTitleCache()
        OnZoneChanged()
        CheckInstanceState()
        FST.FlushTimeAccumulators(time())
        FST.NotifyChanged()

    elseif event == "PLAYER_LEAVING_WORLD" then
        isLeavingWorld = true
        if FST.session then
            FST.FlushTimeAccumulators(time(), true)
        end

    elseif event == "PLAYER_LOGOUT" then
        isLeavingWorld = true
        FST.FinalizeOnLogout()

    elseif event == "PLAYER_MONEY" then
        if FST.session and not isLeavingWorld then
            local money = FST.SafeCall(GetMoney)
            if money ~= nil then
                FST.UpdateMoney(FST.session, money)
                FST.NotifyChanged()
            end
        end

    elseif event == "PLAYER_LEVEL_UP" then
        if FST.session then
            local newLevel = ...
            FST.session.character.levelEnd = tonumber(FST.SafeValue(newLevel)) or FST.session.character.levelEnd
            FST.NotifyChanged()
        end

    elseif event == "ZONE_CHANGED" or event == "ZONE_CHANGED_INDOORS" or event == "ZONE_CHANGED_NEW_AREA" then
        OnZoneChanged()
        if event == "ZONE_CHANGED_NEW_AREA" then
            CheckInstanceState()
        end

    elseif event == "UPDATE_INSTANCE_INFO" then
        CheckInstanceState()

    elseif event == "CHAT_MSG_COMBAT_HOSTILE_DEATH" then
        local msg = ...
        OnChatHostileDeath(msg)

    elseif event == "CHAT_MSG_COMBAT_XP_GAIN" then
        local msg = ...
        OnChatXpGain(msg)

    elseif event == "CHAT_MSG_LOOT" then
        local msg = ...
        OnChatLoot(msg)

    elseif event == "SKILL_LINES_CHANGED" then
        FST.RefreshSkills()

    elseif event == "UNIT_SPELLCAST_SUCCEEDED" then
        -- Oggetti creati con le professioni: non passano dalla finestra di loot.
        -- GetSpellTradeSkillLink collega l'incantesimo di craft all'oggetto prodotto.
        local unit, _, spellID = ...
        if unit == "player" and type(GetSpellTradeSkillLink) == "function" then
            local link = FST.SafeCall(GetSpellTradeSkillLink, spellID)
            if type(link) == "string" and link ~= "" then
                local itemID = tonumber(link:match("item:(%d+)"))
                local itemName = link:match("%[(.+)%]")
                if itemName and itemName ~= "" then
                    local quality = ParseItemQualityFromLink and ParseItemQualityFromLink(link) or 1
                    local classID, subclassID = FST.GetItemClassInfo(itemID, link)
                    RecordGathering("craft", itemID, itemName, quality, classID, subclassID, 1)
                    FST.stats.crafts = (FST.stats.crafts or 0) + 1
                    FST.NotifyChanged()
                end
            end
        end

    elseif event == "PLAYER_TARGET_CHANGED" then
        CacheUnitGUID("target")

    elseif event == "UPDATE_MOUSEOVER_UNIT" then
        CacheUnitGUID("mouseover")

    elseif event == "NAME_PLATE_UNIT_ADDED" then
        local unitToken = ...
        CacheUnitGUID(unitToken)

    elseif event == "LOOT_READY" or event == "LOOT_OPENED" then
        ProcessLootWindow()

    elseif event == "LOOT_CLOSED" then
        wipe(capturedLootSlots)

    elseif event == "QUEST_LOG_UPDATE" then
        RefreshQuestTitleCache()

    elseif event == "QUEST_ACCEPTED" then
        OnQuestAccepted(...)

    elseif event == "QUEST_TURNED_IN" then
        OnQuestTurnedIn(...)

    elseif event == "BOSS_KILL" then
        local encounterID, encounterName = ...
        OnBossKilled(encounterID, encounterName)

    elseif event == "ENCOUNTER_END" then
        local encounterID, encounterName, _, _, success = ...
        if tonumber(FST.SafeValue(success)) == 1 then
            if FST.session and FST.activeDungeonIndex then
                local dg = FST.session.dungeons[FST.activeDungeonIndex]
                local already = false
                local numericID = tonumber(FST.SafeValue(encounterID))
                if dg and dg.bosses then
                    for _, b in ipairs(dg.bosses) do
                        if numericID and b.encounterID == numericID then
                            already = true
                            break
                        end
                    end
                end
                if not already then
                    OnBossKilled(encounterID, encounterName)
                end
            end
        end

    elseif event == "LFG_COMPLETION_REWARD" then
        if FST.session and FST.activeDungeonIndex and FST.session.dungeons[FST.activeDungeonIndex] then
            FST.session.dungeons[FST.activeDungeonIndex].completed = true
            FST.NotifyChanged()
        end
    end
end)

local EVENTS_TO_REGISTER = {
    "PLAYER_LOGIN",
    "PLAYER_ENTERING_WORLD",
    "PLAYER_LEAVING_WORLD",
    "PLAYER_LOGOUT",
    "PLAYER_MONEY",
    "PLAYER_LEVEL_UP",
    "ZONE_CHANGED",
    "ZONE_CHANGED_INDOORS",
    "ZONE_CHANGED_NEW_AREA",
    "UPDATE_INSTANCE_INFO",
    "CHAT_MSG_COMBAT_HOSTILE_DEATH",
    "CHAT_MSG_COMBAT_XP_GAIN",
    "CHAT_MSG_LOOT",
    "SKILL_LINES_CHANGED",
    "UNIT_SPELLCAST_SUCCEEDED",
    "PLAYER_TARGET_CHANGED",
    "UPDATE_MOUSEOVER_UNIT",
    "NAME_PLATE_UNIT_ADDED",
    "LOOT_READY",
    "LOOT_OPENED",
    "LOOT_CLOSED",
    "QUEST_ACCEPTED",
    "QUEST_TURNED_IN",
    "QUEST_LOG_UPDATE",
    "BOSS_KILL",
    "ENCOUNTER_END",
    "LFG_COMPLETION_REWARD",
}

for _, ev in ipairs(EVENTS_TO_REGISTER) do
    local ok = pcall(Tracker.RegisterEvent, Tracker, ev)
    FST.registeredEvents[ev] = ok
end
