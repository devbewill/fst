# Forever Session Tracker (WoW Forever)

Addon per **World of Warcraft: Forever** (`Interface: 16001, 16002` / game type `camelot`) con **pipeline automatica senza database** che sincronizza ogni sessione di gioco su **Git** e la pubblica su **Vercel** con dashboard interattiva e API di query.

## Architettura della Pipeline Automatica

```text
[WoW Forever (Logout/Chiusura)]
        │  scrive automaticamente SavedVariables
        ▼
WTF/Account/<ACCOUNT>/SavedVariables/ForeverSessionTracker.lua
        │  trigger inotify (systemd --user: fst-sync.path)
        ▼
scripts/auto-sync.sh  →  scripts/sync-sessions.js --push
        │  1. Parsa il file Lua (dashboard/lua_parser.js)
        │  2. Unisce lo storico senza perdere sessioni passate
        │  3. Modella i dati interrogabili (dashboard/data_model.js):
        │     • dashboard/data/sessions/<id>.json  (1 file per sessione)
        │     • dashboard/data/manifest.json       (indice leggero + KPI)
        │     • dashboard/data/catalog.json        (tabelle aggregate interrogabili)
        │  4. Committa SOLO dashboard/data/ e fa git push
        ▼
[GitHub / Git Remote] ──▶ [Vercel Deploy automatico]
                             • Webapp Dashboard (caricamento automatico + Esplora & Query)
                             • API REST GET /api/query (filtri su oggetti, mob, zone, quest, dungeon)
```

> **Perché non serve un database?**
> Le sessioni di gioco producono pochi KB di JSON ciascuna. Salvare un file per sessione + un catalogo pre-aggregato (`catalog.json`) su Git permette di avere storico versionato, diff puliti, zero costi/limiti DB e caricamento istantaneo dalla CDN di Vercel.

## Funzionalità registrate in gioco

- **Zone visitate**: elenco in ordine di visita, sottozone, numero di visite e tempo trascorso in ciascuna zona.
- **Mob uccisi e relativi drop per zona**: conteggio uccisioni per creatura, oggetti droppati (nome, quantità, qualità e % drop) con protezioni *Secret Values* (`C_Secrets`).
- **Quest**: quest prese e concluse (zona, orario, XP e gold).
- **Gold**: inizio/fine sessione, bilancio netto e gold/ora.
- **Dungeon**: nome istanza, difficoltà, durata, mob uccisi, boss sconfitti ed esito.
- **Tempo totale**: timer live in gioco e durata salvata al logout (preservata su `/reload`).

## Installazione dell'Addon

Copia (o crea un symlink di) `ForeverSessionTracker` nella cartella AddOns di WoW Forever:

```bash
ln -s "$(pwd)/ForeverSessionTracker" \
  "/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_/Interface/AddOns/ForeverSessionTracker"
```

In gioco apri/chiudi l'overlay in sola lettura dall'icona sulla **Minimappa** o con `/fst`, `/session`, `/forevertracker`.

## Setup Git + Vercel + Automazione Locale

### 1. Collega il repository a Git e Vercel
```bash
git init
git add .
git commit -m "feat: Forever Session Tracker addon, ETL pipeline, and Vercel dashboard"
git branch -M main
git remote add origin <URL_DEL_TUO_REPO_GITHUB>
git push -u origin main
```

Su **Vercel**:
1. Clicca **Add New → Project** e importa il repository Git.
2. Lascia le impostazioni di default: [vercel.json](vercel.json) configura già `dashboard/` come sito statico e `api/query.js` come API serverless.
3. Premi **Deploy**. Da quel momento ogni `git push` aggiornerà la webapp in pochi secondi.

### 2. Attiva la sincronizzazione automatica a fine sessione (Linux `systemd`)
```bash
npm run install:auto
```

Lo script [scripts/install-automation.sh](scripts/install-automation.sh):
- Individua automaticamente il file `ForeverSessionTracker.lua` in `WTF/Account/*/SavedVariables/`.
- Salva la configurazione locale in `scripts/sync.config.json` (ignorato da Git).
- Installa e attiva il watcher `systemd --user` (`fst-sync.path` + `fst-sync.service`) con consumo CPU zero.

Da questo momento, ogni volta che fai logout o chiudi WoW, i dati vengono modellati, committati e pushati su Git automaticamente (i `/reload` intermedi vengono ignorati per evitare deploy inutili).

Comandi utili:
- `npm run sync` — sincronizza e modella localmente senza fare commit/push
- `npm run sync:push` — sincronizza, committa e fa push subito
- `npm run dev` — avvia la dashboard + `/api/query` in locale su `http://127.0.0.1:8765`
- `npm run uninstall:auto` — disattiva e rimuove il watcher systemd
- `tail -f ~/.local/state/forever-session-tracker/sync.log` — controlla i log delle sincronizzazioni

## Interrogare i dati (Webapp & API `/api/query`)

Oltre alla vista **Esplora & Query** integrata nella dashboard, su Vercel (e in locale con `npm run dev`) è attiva l'API JSON:

- **Drop rari/epici ordinati per quantità**:
  `GET /api/query?entity=items&minQuality=3&sort=totalCount&dir=desc`
- **Mob più uccisi in una zona**:
  `GET /api/query?entity=mobs&zone=Westfall&sort=totalKills`
- **Zone con più tempo o kill/ora**:
  `GET /api/query?entity=zones&sort=killsPerHour`
- **Quest concluse da un personaggio**:
  `GET /api/query?entity=quests&status=completed&character=Aldric`
- **Run dungeon completati**:
  `GET /api/query?entity=dungeons&completed=true`
- **Dettaglio di una singola sessione**:
  `GET /api/query?sessionId=<SESSION_ID>`

La dashboard continua inoltre a funzionare anche **offline** aprendo direttamente `dashboard/index.html` via `file://` e trascinando `ForeverSessionTracker.lua`.

## Economia e farming (1.5.0)

In Panoramica e nelle singole sessioni, **Dove farmare** ordina le zone per valore dei drop per ora di permanenza e i mob per valore per kill. La proposta richiede almeno 10 kill in due sessioni, prezzi per almeno l’80% delle unità e nessun singolo pezzo oltre metà del valore. I drop precedenti alla 1.5 hanno origine ignota. Nelle nuove sessioni le attribuzioni dedotte dalla chat richiedono un mob recente nella stessa zona senza altre specie negli ultimi cinque secondi.

Commissione (5%) e quota venduta (100%) sono ipotesi modificabili. Il valore per unità è il massimo tra mercante e prezzo di mercato corretto per le due percentuali. Depositi esclusi, invenduto a zero. Il calcolatore accetta costi totali e prezzi unitari in rame. La colonna di variazione usa almeno tre osservazioni nei sette giorni precedenti al prezzo disponibile. Il sync con push tenta di aggiornare le quotazioni quando importa nuove sessioni, conservando la cache in caso di errore.

Entrate e uscite misurano le variazioni osservate del portafoglio dalla versione 1.5, inclusi scambi e vendite. Non sommare le stime al saldo. I materiali provenienti da nodi sono separati dai drop dei mob.

Verifiche locali con `node scripts/check-model.js`, `node scripts/check-economy.js` e `luac5.1 -p` su ogni file Lua.
