#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DEFAULT_WOW_DIR="/home/ste/Games/battlenet/drive_c/Program Files (x86)/World of Warcraft/_forever_"
WOW_DIR="${1:-${WOW_FOREVER_DIR:-$DEFAULT_WOW_DIR}}"
SYSTEMD_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
CONFIG_FILE="$SCRIPT_DIR/sync.config.json"

NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "Errore: 'node' non trovato nel PATH." >&2
  exit 1
fi
NODE_DIR="$(dirname "$NODE_BIN")"

ACCOUNT_ROOT="$WOW_DIR/WTF/Account"
if [[ ! -d "$ACCOUNT_ROOT" ]]; then
  echo "Errore: cartella account WoW non trovata in:" >&2
  echo "  $ACCOUNT_ROOT" >&2
  echo "Passa il percorso della cartella _forever_ come argomento:" >&2
  echo "  $0 \"/percorso/a/World of Warcraft/_forever_\"" >&2
  exit 1
fi

mapfile -t SAVED_VARS_DIRS < <(find "$ACCOUNT_ROOT" -mindepth 2 -maxdepth 2 -type d -name "SavedVariables" | sort)
if [[ ${#SAVED_VARS_DIRS[@]} -eq 0 ]]; then
  echo "Nessuna cartella SavedVariables trovata in $ACCOUNT_ROOT." >&2
  echo "Avvia WoW almeno una volta con l'addon attivo e riprova." >&2
  exit 1
fi

# Build sync.config.json (machine-local, gitignored)
PATHS_JSON=""
PATH_UNIT_LINES=""
for dir in "${SAVED_VARS_DIRS[@]}"; do
  lua_file="$dir/ForeverSessionTracker.lua"
  if [[ -n "$PATHS_JSON" ]]; then
    PATHS_JSON+=",
"
  fi
  PATHS_JSON+="    \"$lua_file\""
  PATH_UNIT_LINES+="PathChanged=$lua_file
"
done

cat >"$CONFIG_FILE" <<EOF
{
  "wowDir": "$WOW_DIR",
  "includeLive": false,
  "savedVariablesPaths": [
$PATHS_JSON
  ]
}
EOF

chmod +x "$SCRIPT_DIR/auto-sync.sh" "$SCRIPT_DIR/sync-sessions.js"

mkdir -p "$SYSTEMD_DIR"

cat >"$SYSTEMD_DIR/fst-sync.path" <<EOF
[Unit]
Description=Watch WoW Forever Session Tracker SavedVariables

[Path]
${PATH_UNIT_LINES}MakeDirectory=no
Unit=fst-sync.service

[Install]
WantedBy=default.target
EOF

cat >"$SYSTEMD_DIR/fst-sync.service" <<EOF
[Unit]
Description=Sync Forever Session Tracker data to Git and Vercel
After=network-online.target

[Service]
Type=oneshot
WorkingDirectory=$REPO_DIR
Environment=FST_NODE_BIN=$NODE_BIN
Environment=PATH=$NODE_DIR:/usr/local/bin:/usr/bin:/bin
ExecStart=$SCRIPT_DIR/auto-sync.sh
EOF

systemctl --user daemon-reload
systemctl --user enable --now fst-sync.path

echo "Automazione installata e attiva!"
echo ""
echo "File monitorati:"
for dir in "${SAVED_VARS_DIRS[@]}"; do
  echo "  - $dir/ForeverSessionTracker.lua"
done
echo ""
echo "Config locale salvata in: $CONFIG_FILE"
echo "Stato watcher:            systemctl --user status fst-sync.path"
echo "Log sincronizzazioni:     tail -f ${XDG_STATE_HOME:-$HOME/.local/state}/forever-session-tracker/sync.log"
echo "Test manuale immediato:   npm run sync"
