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
