local ADDON_NAME, FST = ...

local Overlay = {}
FST.Overlay = Overlay

local backdropTemplate = BackdropTemplateMixin and "BackdropTemplate" or nil
local frame = nil
local activeTab = "summary"
local linePool = {}
local lastTickTime = 0

local TAB_DEFS = {
    { id = "summary", label = "Riepilogo" },
    { id = "zones",   label = "Zone & Mob" },
    { id = "quests",  label = "Quest" },
    { id = "dungeons", label = "Dungeon" },
}

local function FormatClock(ts)
    if not ts then
        return "--:--"
    end
    return date("%H:%M:%S", ts)
end

local function CreateOverlayFrame()
    if frame then
        return frame
    end

    frame = CreateFrame("Frame", "ForeverSessionTrackerOverlay", UIParent, backdropTemplate)
    frame:SetSize(480, 540)
    frame:SetPoint("CENTER", UIParent, "CENTER", 0, 20)
    frame:SetFrameStrata("DIALOG")
    frame:SetClampedToScreen(true)
    frame:EnableMouse(true)
    frame:SetMovable(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    frame:Hide()

    if frame.SetBackdrop then
        frame:SetBackdrop({
            bgFile = "Interface\\DialogFrame\\UI-DialogBox-Background-Dark",
            edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
            tile = true,
            tileSize = 16,
            edgeSize = 14,
            insets = { left = 3, right = 3, top = 3, bottom = 3 },
        })
        frame:SetBackdropColor(0.06, 0.08, 0.12, 0.92)
        frame:SetBackdropBorderColor(0.78, 0.64, 0.28, 0.9)
    end

    table.insert(UISpecialFrames, "ForeverSessionTrackerOverlay")

    -- Title bar
    local title = frame:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    title:SetPoint("TOPLEFT", frame, "TOPLEFT", 14, -12)
    title:SetText("|cffffd100Forever Session Tracker|r")
    frame.title = title

    local readOnlyBadge = frame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    readOnlyBadge:SetPoint("LEFT", title, "RIGHT", 8, 0)
    readOnlyBadge:SetText("|cff94a3b8[Sola Lettura]|r")

    local closeBtn = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
    closeBtn:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -4, -4)
    closeBtn:SetScript("OnClick", function()
        frame:Hide()
    end)

    -- Header summary bar (always visible)
    local headerBox = CreateFrame("Frame", nil, frame, backdropTemplate)
    headerBox:SetPoint("TOPLEFT", frame, "TOPLEFT", 12, -38)
    headerBox:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -12, -38)
    headerBox:SetHeight(64)
    if headerBox.SetBackdrop then
        headerBox:SetBackdrop({
            bgFile = "Interface\\Buttons\\WHITE8x8",
            edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
            tile = false,
            edgeSize = 10,
            insets = { left = 2, right = 2, top = 2, bottom = 2 },
        })
        headerBox:SetBackdropColor(0.10, 0.13, 0.19, 0.95)
        headerBox:SetBackdropBorderColor(0.25, 0.32, 0.45, 0.8)
    end

    frame.metaText = headerBox:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    frame.metaText:SetPoint("TOPLEFT", headerBox, "TOPLEFT", 10, -8)
    frame.metaText:SetPoint("TOPRIGHT", headerBox, "TOPRIGHT", -10, -8)
    frame.metaText:SetJustifyH("LEFT")

    frame.timerText = headerBox:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    frame.timerText:SetPoint("TOPLEFT", frame.metaText, "BOTTOMLEFT", 0, -5)
    frame.timerText:SetPoint("RIGHT", headerBox, "RIGHT", -10, 0)
    frame.timerText:SetJustifyH("LEFT")

    frame.goldText = headerBox:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    frame.goldText:SetPoint("TOPLEFT", frame.timerText, "BOTTOMLEFT", 0, -5)
    frame.goldText:SetPoint("RIGHT", headerBox, "RIGHT", -10, 0)
    frame.goldText:SetJustifyH("LEFT")

    -- Read-only view tabs
    frame.tabButtons = {}
    local prevTab = nil
    for _, def in ipairs(TAB_DEFS) do
        local btn = CreateFrame("Button", nil, frame, backdropTemplate)
        btn:SetSize(108, 24)
        if not prevTab then
            btn:SetPoint("TOPLEFT", headerBox, "BOTTOMLEFT", 0, -8)
        else
            btn:SetPoint("LEFT", prevTab, "RIGHT", 6, 0)
        end

        if btn.SetBackdrop then
            btn:SetBackdrop({
                bgFile = "Interface\\Buttons\\WHITE8x8",
                edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
                tile = false,
                edgeSize = 8,
                insets = { left = 2, right = 2, top = 2, bottom = 2 },
            })
        end

        local lbl = btn:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
        lbl:SetPoint("CENTER")
        lbl:SetText(def.label)
        btn.label = lbl
        btn.tabId = def.id

        btn:SetScript("OnClick", function()
            activeTab = def.id
            Overlay.Refresh()
        end)

        frame.tabButtons[def.id] = btn
        prevTab = btn
    end

    -- Scrollable read-only content area
    local scrollContainer = CreateFrame("Frame", nil, frame, backdropTemplate)
    scrollContainer:SetPoint("TOPLEFT", headerBox, "BOTTOMLEFT", 0, -38)
    scrollContainer:SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", -12, 12)
    if scrollContainer.SetBackdrop then
        scrollContainer:SetBackdrop({
            bgFile = "Interface\\Buttons\\WHITE8x8",
            edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
            tile = false,
            edgeSize = 10,
            insets = { left = 2, right = 2, top = 2, bottom = 2 },
        })
        scrollContainer:SetBackdropColor(0.05, 0.07, 0.10, 0.90)
        scrollContainer:SetBackdropBorderColor(0.25, 0.32, 0.45, 0.7)
    end

    local scrollFrame = CreateFrame("ScrollFrame", "ForeverSessionTrackerScrollFrame", scrollContainer, "UIPanelScrollFrameTemplate")
    scrollFrame:SetPoint("TOPLEFT", scrollContainer, "TOPLEFT", 8, -8)
    scrollFrame:SetPoint("BOTTOMRIGHT", scrollContainer, "BOTTOMRIGHT", -28, 8)

    local content = CreateFrame("Frame", nil, scrollFrame)
    content:SetSize(410, 1)
    scrollFrame:SetScrollChild(content)

    frame.scrollFrame = scrollFrame
    frame.content = content

    -- Live 1-second timer tick only while overlay is visible
    frame:SetScript("OnUpdate", function(_, elapsed)
        lastTickTime = lastTickTime + elapsed
        if lastTickTime >= 1.0 then
            lastTickTime = 0
            Overlay.Refresh()
        end
    end)

    frame:SetScript("OnShow", function()
        lastTickTime = 0
        Overlay.Refresh()
    end)

    return frame
end

-- ---------------------------------------------------------------------------
-- Line Pool Rendering (zero allocations during live refresh)
-- ---------------------------------------------------------------------------

local function AcquireLine(index, fontObject)
    local line = linePool[index]
    if not line then
        line = frame.content:CreateFontString(nil, "OVERLAY", fontObject or "GameFontHighlightSmall")
        line:SetJustifyH("LEFT")
        line:SetWordWrap(true)
        linePool[index] = line
    else
        line:SetFontObject(fontObject or "GameFontHighlightSmall")
    end
    line:Show()
    return line
end

local function RenderLines(entries)
    for _, fs in ipairs(linePool) do
        fs:Hide()
    end

    local yOffset = -4
    local contentWidth = frame.scrollFrame:GetWidth()
    if not contentWidth or contentWidth < 100 then
        contentWidth = 410
    end
    frame.content:SetWidth(contentWidth)

    for i, item in ipairs(entries) do
        local fs = AcquireLine(i, item.font or "GameFontHighlightSmall")
        fs:ClearAllPoints()
        fs:SetPoint("TOPLEFT", frame.content, "TOPLEFT", item.indent or 4, yOffset)
        fs:SetWidth(contentWidth - (item.indent or 4) - 6)
        fs:SetHeight(0)
        fs:SetText(item.text or "")

        local h = fs:GetStringHeight()
        if not h or h < 12 then
            h = 14
        end
        yOffset = yOffset - h - (item.spaceAfter or 4)
    end

    frame.content:SetHeight(math.max(1, math.abs(yOffset) + 8))
    if frame.scrollFrame.UpdateScrollChildRect then
        frame.scrollFrame:UpdateScrollChildRect()
    end
end

local function BuildSummaryEntries(session, now)
    local entries = {}
    local function add(text, opts)
        opts = opts or {}
        opts.text = text
        table.insert(entries, opts)
    end

    local totalDuration = math.max(0, now - (session.startTime or now))
    local goldStart = session.goldStart or 0
    local goldEnd = session.goldEnd or goldStart
    local goldDelta = goldEnd - goldStart

    add("|cffffd100PANORAMICA SESSIONE|r", { font = "GameFontNormal", spaceAfter = 6 })
    add(string.format("Inizio sessione: |cffffffff%s|r", FormatClock(session.startTime)))
    add(string.format("Durata totale: |cff38bdf8%s|r", FST.FormatDuration(totalDuration)))
    add(string.format("Livello: |cffffffff%d -> %d|r", session.character.levelStart or 1, session.character.levelEnd or 1), { spaceAfter = 8 })

    add("|cffffd100ECONOMIA|r", { font = "GameFontNormal", spaceAfter = 4 })
    add(string.format("Gold iniziali: %s", FST.FormatMoney(goldStart)))
    add(string.format("Gold attuali: %s", FST.FormatMoney(goldEnd)))
    add(string.format("Bilancio netto: %s", FST.FormatMoney(goldDelta, true)), { spaceAfter = 8 })

    if session.moneyIn and session.moneyOut then
        add("Entrate: " .. FST.FormatMoney(session.moneyIn))
        add("Uscite: " .. FST.FormatMoney(session.moneyOut))
    end
    if totalDuration >= 60 then
        add("Saldo / ora: " .. FST.FormatMoney(math.floor(goldDelta * 3600 / totalDuration), true))
    end

    add("|cffffd100ATTIVITA'|r", { font = "GameFontNormal", spaceAfter = 4 })
    add(string.format("Zone visitate: |cffffffff%d|r", #session.zonesOrder))
    add(string.format("Mob uccisi: |cffffffff%d|r", session.totals.kills or 0))
    add(string.format("Oggetti droppati: |cffffffff%d|r", session.totals.drops or 0))
    add(string.format("Quest prese: |cffffffff%d|r  |  Quest concluse: |cff4ade80%d|r",
        session.totals.questsAccepted or 0, session.totals.questsCompleted or 0))
    add(string.format("Dungeon effettuati: |cffffffff%d|r", #session.dungeons), { spaceAfter = 8 })

    if FST.activeDungeonIndex and session.dungeons[FST.activeDungeonIndex] then
        local dg = session.dungeons[FST.activeDungeonIndex]
        local dgDur = math.max(0, now - dg.startTime)
        add("|cff4ade80DUNGEON IN CORSO|r", { font = "GameFontNormal", spaceAfter = 4 })
        add(string.format("%s (%s) - %s", dg.name, dg.difficultyName ~= "" and dg.difficultyName or dg.instanceType, FST.FormatDuration(dgDur)), { spaceAfter = 8 })
    end

    if type(session.skills) == "table" then
        local skillRows = {}
        for _, sk in pairs(session.skills) do
            table.insert(skillRows, sk)
        end
        if #skillRows > 0 then
            table.sort(skillRows, function(a, b)
                local da = (a.rankEnd or 0) - (a.rankStart or 0)
                local db = (b.rankEnd or 0) - (b.rankStart or 0)
                if da ~= db then return da > db end
                return tostring(a.name) < tostring(b.name)
            end)
            add("|cffffd100PROFESSIONI|r", { font = "GameFontNormal", spaceAfter = 4 })
            for i = 1, math.min(#skillRows, 6) do
                local sk = skillRows[i]
                local delta = (sk.rankEnd or 0) - (sk.rankStart or 0)
                local deltaTxt = delta > 0 and string.format(" |cff4ade80(+%d)|r", delta) or ""
                add(string.format("%s: |cffffffff%d|r/%d%s", sk.name or "?", sk.rankEnd or 0, sk.max or 0, deltaTxt), { indent = 10 })
            end
        end
    end

    if type(session.gathering) == "table" then
        local gathers = {}
        local totalGathered = 0
        for _, g in pairs(session.gathering) do
            table.insert(gathers, g)
            totalGathered = totalGathered + (g.count or 0)
        end
        if #gathers > 0 then
            table.sort(gathers, function(a, b) return (a.count or 0) > (b.count or 0) end)
            add("|cffffd100MATERIALI RACCOLTI|r", { font = "GameFontNormal", spaceAfter = 4 })
            add(string.format("Totale: |cffffffff%d|r oggetti in %d tipi", totalGathered, #gathers))
            for i = 1, math.min(#gathers, 5) do
                local g = gathers[i]
                add(string.format("%s: |cffffffffx%d|r", g.itemName or "?", g.count or 0), { indent = 10 })
            end
            add("", { spaceAfter = 6 })
        end
    end

    if #session.zonesOrder > 0 then
        add("|cffffd100ZONE VISITATE IN ORDINE|r", { font = "GameFontNormal", spaceAfter = 4 })
        for idx, zName in ipairs(session.zonesOrder) do
            local z = session.zones[zName]
            if z then
                local activeTag = (zName == session.currentZone) and " |cff4ade80(Attuale)|r" or ""
                add(string.format("%d. |cffffffff%s|r%s - %s (%d uccisioni)",
                    idx, z.name, activeTag, FST.FormatDuration(z.timeSpent or 0), z.killsTotal or 0), { indent = 10 })
            end
        end
    end

    return entries
end

local function BuildZonesAndMobsEntries(session)
    local entries = {}
    local function add(text, opts)
        opts = opts or {}
        opts.text = text
        table.insert(entries, opts)
    end

    if #session.zonesOrder == 0 then
        add("|cff94a3b8Nessuna zona registrata finora.|r")
        return entries
    end

    for _, zName in ipairs(session.zonesOrder) do
        local z = session.zones[zName]
        if z then
            local activeTag = (zName == session.currentZone) and " |cff4ade80[Attuale]|r" or ""
            add(string.format("|cffffd100%s|r%s  |cff94a3b8(%s - %d kill)|r",
                z.name, activeTag, FST.FormatDuration(z.timeSpent or 0), z.killsTotal or 0),
                { font = "GameFontNormal", spaceAfter = 4 })

            local mobList = {}
            for _, mob in pairs(z.mobs or {}) do
                table.insert(mobList, mob)
            end
            table.sort(mobList, function(a, b)
                if (a.kills or 0) ~= (b.kills or 0) then
                    return (a.kills or 0) > (b.kills or 0)
                end
                return (a.name or "") < (b.name or "")
            end)

            if #mobList == 0 then
                add("|cff64748bNessun mob ucciso in questa zona.|r", { indent = 14, spaceAfter = 6 })
            else
                for _, mob in ipairs(mobList) do
                    add(string.format("|cffffffff%s|r  |cff38bdf8x%d|r", mob.name, mob.kills or 0),
                        { indent = 14, spaceAfter = 2 })

                    local dropList = {}
                    for _, d in pairs(mob.drops or {}) do
                        table.insert(dropList, d)
                    end
                    table.sort(dropList, function(a, b)
                        if (a.quality or 1) ~= (b.quality or 1) then
                            return (a.quality or 1) > (b.quality or 1)
                        end
                        return (a.count or 0) > (b.count or 0)
                    end)

                    for _, d in ipairs(dropList) do
                        local coloredName = FST.ColorByQuality("[" .. (d.itemName or "Oggetto") .. "]", d.quality)
                        add(string.format("- %s x%d", coloredName, d.count or 1), { indent = 26, spaceAfter = 2 })
                    end
                end
                -- Spacer after zone block
                add("", { spaceAfter = 4 })
            end
        end
    end

    return entries
end

local function BuildQuestsEntries(session)
    local entries = {}
    local function add(text, opts)
        opts = opts or {}
        opts.text = text
        table.insert(entries, opts)
    end

    local completed = session.quests.completed or {}
    local accepted = session.quests.accepted or {}

    add(string.format("|cff4ade80QUEST CONCLUSE (%d)|r", #completed), { font = "GameFontNormal", spaceAfter = 4 })
    if #completed == 0 then
        add("|cff64748bNessuna quest conclusa in questa sessione.|r", { indent = 10, spaceAfter = 8 })
    else
        for i = #completed, 1, -1 do
            local q = completed[i]
            local extra = ""
            if (q.moneyReward or 0) > 0 then
                extra = "  (" .. FST.FormatMoney(q.moneyReward) .. ")"
            end
            add(string.format("|cff94a3b8[%s]|r |cffffffff%s|r |cff64748b(%s)|r%s",
                FormatClock(q.timestamp), q.title or "Quest", q.zone or "?", extra), { indent = 10, spaceAfter = 3 })
        end
        add("", { spaceAfter = 6 })
    end

    add(string.format("|cffffd100QUEST PRESE (%d)|r", #accepted), { font = "GameFontNormal", spaceAfter = 4 })
    if #accepted == 0 then
        add("|cff64748bNessuna quest presa in questa sessione.|r", { indent = 10 })
    else
        for i = #accepted, 1, -1 do
            local q = accepted[i]
            add(string.format("|cff94a3b8[%s]|r |cffffffff%s|r |cff64748b(%s)|r",
                FormatClock(q.timestamp), q.title or "Quest", q.zone or "?"), { indent = 10, spaceAfter = 3 })
        end
    end

    return entries
end

local function BuildDungeonsEntries(session, now)
    local entries = {}
    local function add(text, opts)
        opts = opts or {}
        opts.text = text
        table.insert(entries, opts)
    end

    local dungeons = session.dungeons or {}
    add(string.format("|cffffd100DUNGEON DELLA SESSIONE (%d)|r", #dungeons), { font = "GameFontNormal", spaceAfter = 6 })

    if #dungeons == 0 then
        add("|cff64748bNessun dungeon effettuato in questa sessione.|r", { indent = 10 })
        return entries
    end

    for idx = #dungeons, 1, -1 do
        local dg = dungeons[idx]
        local dur = dg.endTime and (dg.duration or (dg.endTime - dg.startTime)) or math.max(0, now - dg.startTime)
        local statusStr
        if not dg.endTime then
            statusStr = "|cff4ade80In corso|r"
        elseif dg.completed then
            statusStr = "|cffffd100Completato|r"
        else
            statusStr = "|cff94a3b8Uscito|r"
        end

        local diff = (dg.difficultyName and dg.difficultyName ~= "") and (" (" .. dg.difficultyName .. ")") or ""
        add(string.format("|cffffffff%d. %s%s|r - %s", idx, dg.name or "Dungeon", diff, statusStr),
            { font = "GameFontNormal", spaceAfter = 2 })
        add(string.format("Inizio: %s  |  Durata: |cff38bdf8%s|r  |  Kill: %d",
            FormatClock(dg.startTime), FST.FormatDuration(dur), dg.kills or 0),
            { indent = 14, spaceAfter = 3 })

        if dg.bosses and #dg.bosses > 0 then
            local names = {}
            for _, b in ipairs(dg.bosses) do
                table.insert(names, b.name or "Boss")
            end
            add("Boss sconfitti: |cffffd100" .. table.concat(names, ", ") .. "|r", { indent = 14, spaceAfter = 6 })
        else
            add("", { spaceAfter = 4 })
        end
    end

    return entries
end

function Overlay.Refresh()
    if not frame or not frame:IsShown() then
        return
    end
    if not FST.session then
        FST.InitSession(false, false)
        if FST.EnsureCurrentZone then
            FST.EnsureCurrentZone()
        end
    end
    if not FST.session then
        return
    end

    local now = time()
    FST.FlushTimeAccumulators(now)

    local session = FST.session
    local char = session.character or {}
    local duration = math.max(0, now - (session.startTime or now))
    local goldStart = session.goldStart or 0
    local goldEnd = session.goldEnd or goldStart
    local delta = goldEnd - goldStart

    frame.metaText:SetText(string.format("|cffffffff%s|r (%s Lv.%d)  |  Zona: |cff38bdf8%s|r",
        char.name or "?", char.classLocalized or "", char.levelEnd or 1, session.currentZone or "?"))
    frame.timerText:SetText(string.format("Tempo Sessione: |cff38bdf8%s|r", FST.FormatDuration(duration)))
    frame.goldText:SetText(string.format("Gold: %s -> %s  (%s)",
        FST.FormatMoney(goldStart), FST.FormatMoney(goldEnd), FST.FormatMoney(delta, true)))

    for id, btn in pairs(frame.tabButtons) do
        if btn.SetBackdropColor then
            if id == activeTab then
                btn:SetBackdropColor(0.20, 0.27, 0.40, 1.0)
                btn:SetBackdropBorderColor(0.95, 0.78, 0.25, 1.0)
                btn.label:SetTextColor(1, 0.85, 0.25)
            else
                btn:SetBackdropColor(0.09, 0.12, 0.18, 0.9)
                btn:SetBackdropBorderColor(0.25, 0.32, 0.45, 0.7)
                btn.label:SetTextColor(0.8, 0.85, 0.92)
            end
        end
    end

    local entries
    if activeTab == "zones" then
        entries = BuildZonesAndMobsEntries(session)
    elseif activeTab == "quests" then
        entries = BuildQuestsEntries(session)
    elseif activeTab == "dungeons" then
        entries = BuildDungeonsEntries(session, now)
    else
        entries = BuildSummaryEntries(session, now)
    end

    RenderLines(entries)
end

function Overlay.Toggle()
    local f = CreateOverlayFrame()
    if f:IsShown() then
        f:Hide()
    else
        f:Show()
        Overlay.Refresh()
    end
end

-- ---------------------------------------------------------------------------
-- Minimap Toggle Button (Read-only launcher, no settings)
-- ---------------------------------------------------------------------------

local function CreateMinimapButton()
    if not Minimap then
        return
    end
    local btn = CreateFrame("Button", "ForeverSessionTrackerMinimapButton", Minimap)
    btn:SetSize(31, 31)
    btn:SetFrameStrata("MEDIUM")
    btn:SetFrameLevel(8)
    btn:SetHighlightTexture("Interface\\Minimap\\UI-Minimap-ZoomButton-Highlight")

    -- Position neatly on bottom-left edge of Minimap
    local angle = math.rad(215)
    local radius = 80
    btn:SetPoint("CENTER", Minimap, "CENTER", math.cos(angle) * radius, math.sin(angle) * radius)

    local overlayTex = btn:CreateTexture(nil, "OVERLAY")
    overlayTex:SetSize(53, 53)
    overlayTex:SetTexture("Interface\\Minimap\\MiniMap-TrackingBorder")
    overlayTex:SetPoint("TOPLEFT")

    local icon = btn:CreateTexture(nil, "BACKGROUND")
    icon:SetSize(20, 20)
    icon:SetTexture("Interface\\Icons\\INV_Misc_PocketWatch_01")
    icon:SetPoint("CENTER", 0, 1)

    btn:SetScript("OnClick", function()
        Overlay.Toggle()
    end)

    btn:SetScript("OnEnter", function(self)
        if GameTooltip then
            GameTooltip:SetOwner(self, "ANCHOR_LEFT")
            GameTooltip:AddLine("Forever Session Tracker", 1, 0.82, 0)
            GameTooltip:AddLine("Clicca per aprire/chiudere l'overlay (sola lettura)", 0.8, 0.85, 0.9, true)
            GameTooltip:Show()
        end
    end)

    btn:SetScript("OnLeave", function()
        if GameTooltip then
            GameTooltip:Hide()
        end
    end)
end

-- Register live updates & slash commands
FST.RegisterListener(function()
    if frame and frame:IsShown() then
        Overlay.Refresh()
    end
end)

local initFrame = CreateFrame("Frame")
initFrame:RegisterEvent("PLAYER_LOGIN")
initFrame:SetScript("OnEvent", function(self)
    CreateMinimapButton()
    self:UnregisterEvent("PLAYER_LOGIN")
end)

SLASH_FOREVERSESSIONTRACKER1 = "/fst"
SLASH_FOREVERSESSIONTRACKER2 = "/session"
SLASH_FOREVERSESSIONTRACKER3 = "/forevertracker"

-- /fst diag: contatori vivi (non salvati) per capire se l'addon riceve e riconosce
-- gli eventi. Serve a distinguere "non arriva niente" da "arriva e non lo capisco".
local function SortEventCounts(events)
    local rows = {}
    for ev, n in pairs(events or {}) do
        table.insert(rows, { ev = tostring(ev), n = tonumber(n) or 0 })
    end
    table.sort(rows, function(a, b)
        if a.n ~= b.n then return a.n > b.n end
        return a.ev < b.ev
    end)
    return rows
end

local function PrintDiag()
    local tag = "|cffffd100[FST]|r "
    local st = FST.stats or {}
    local s = FST.session

    if s then
        print(tag .. string.format("Sessione %s · zona %s · durata %s",
            tostring(s.id), tostring(s.currentZone), FST.FormatDuration(s.duration or 0)))
        print(tag .. string.format("Kill %d (chat %d, loot %d) · drop %d · quest %d/%d · dungeon %d",
            s.totals.kills or 0,
            (st.kills and st.kills.chat) or 0, (st.kills and st.kills.loot) or 0,
            s.totals.drops or 0, s.totals.questsCompleted or 0, s.totals.questsAccepted or 0,
            s.totals.dungeons or 0))
    else
        print(tag .. "Nessuna sessione attiva: i contatori qui sotto valgono comunque da quando l'addon è caricato.")
    end

    local db = type(ForeverSessionTrackerDB) == "table" and ForeverSessionTrackerDB or nil
    local pending = (db and type(db.sessions) == "table") and #db.sessions or 0
    local dropped = (db and tonumber(db.droppedSessions)) or 0
    print(tag .. string.format("Coda di sync: %d sessioni in SavedVariables (cap %d) — lo storico vive su git",
        pending, FST.MAX_ARCHIVED_SESSIONS or 5))
    if dropped > 0 then
        print("|cffff6b6b[FST]|r " .. dropped .. " sessioni scartate senza essere sincronizzate: watcher o push non funzionano.")
    end

    local chat = st.chat or {}
    print(tag .. string.format("Chat: morte %d (riconosciute %d) · xp %d (riconosciute %d) · loot %d (riconosciute %d) · finestre di loot %d",
        chat.death or 0, chat.deathMatched or 0,
        chat.xp or 0, chat.xpMatched or 0,
        chat.loot or 0, chat.lootMatched or 0,
        st.lootWindows or 0))

    local rows = SortEventCounts(st.events)
    if #rows > 0 then
        local parts = {}
        for i = 1, math.min(#rows, 10) do
            table.insert(parts, string.format("%s x%d", rows[i].ev, rows[i].n))
        end
        print(tag .. "Eventi ricevuti: " .. table.concat(parts, " · "))
    else
        print(tag .. "Nessun evento ricevuto da quando l'addon è caricato.")
    end

    local skipped = {}
    for ev, ok in pairs(FST.registeredEvents or {}) do
        if not ok then table.insert(skipped, ev) end
    end
    if #skipped > 0 then
        table.sort(skipped)
        print(tag .. "Eventi non registrabili su questo client: " .. table.concat(skipped, ", "))
    end

    -- I due casi in cui i numeri mentono senza dare errore.
    if (chat.death or 0) + (chat.xp or 0) == 0 and (st.lootWindows or 0) > 0 then
        print("|cffff6b6b[FST]|r Nessun messaggio di morte/XP, ma sono state aperte finestre di loot: i kill stanno arrivando solo dal credito da loot (possibile sottostima).")
    end
    if (chat.death or 0) > 0 and (chat.deathMatched or 0) == 0 then
        print("|cffff6b6b[FST]|r Messaggi di morte ricevuti ma nessuno riconosciuto: formato inatteso di UNITDIESOTHER per questa lingua.")
    end
end

SlashCmdList["FOREVERSESSIONTRACKER"] = function(msg)
    local cmd = type(msg) == "string" and msg:lower():match("^%s*(%S+)") or ""
    if cmd == "status" then
        local s = FST.session
        local skipped = {}
        for ev, ok in pairs(FST.registeredEvents or {}) do
            if not ok then
                table.insert(skipped, ev)
            end
        end
        table.sort(skipped)
        if s then
            print(string.format("|cffffd100[FST]|r Sessione attiva: %s | Zona: %s | Kill: %d | Drop: %d | Quest: %d/%d",
                tostring(s.id), tostring(s.currentZone), s.totals.kills or 0, s.totals.drops or 0,
                s.totals.questsCompleted or 0, s.totals.questsAccepted or 0))
        else
            print("|cffffd100[FST]|r Nessuna sessione inizializzata.")
        end
        if #skipped > 0 then
            print("|cffffd100[FST]|r Eventi non supportati dal client (saltati): " .. table.concat(skipped, ", "))
        end
        return
    end
    if cmd == "diag" or cmd == "debug" then
        PrintDiag()
        return
    end
    Overlay.Toggle()
end
