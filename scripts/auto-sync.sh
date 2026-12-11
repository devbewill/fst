#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
LOG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/forever-session-tracker"
LOG_FILE="$LOG_DIR/sync.log"
LOCK_FILE="/tmp/forever-session-tracker-sync.lock"

mkdir -p "$LOG_DIR"

# Prevent concurrent executions when WoW writes .lua and .lua.bak in quick succession
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

# Give WoW a moment to finish atomic rename/flush of SavedVariables
sleep 2

# Ensure node and git are reachable even under minimal systemd PATH
export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"

NODE_BIN="${FST_NODE_BIN:-$(command -v node || true)}"
if [[ -z "$NODE_BIN" ]]; then
  echo "[$(date -Iseconds)] ERROR: node not found in PATH ($PATH)" >>"$LOG_FILE"
  exit 1
fi

{
  echo "[$(date -Iseconds)] Triggered SavedVariables sync..."
  OUTPUT="$("$NODE_BIN" "$REPO_DIR/scripts/sync-sessions.js" --push 2>&1)" || {
    STATUS=$?
    echo "$OUTPUT"
    echo "[$(date -Iseconds)] Sync failed with exit code $STATUS"
    if command -v notify-send >/dev/null 2>&1; then
      notify-send -u normal "Forever Session Tracker" "Errore sync/push sessione. Controlla $LOG_FILE" || true
    fi
    exit "$STATUS"
  }
  echo "$OUTPUT"

  if echo "$OUTPUT" | grep -q "Pushed to git remote"; then
    if command -v notify-send >/dev/null 2>&1; then
      SUMMARY="$(echo "$OUTPUT" | grep "Git commit created:" | sed 's/.*Git commit created: //')"
      notify-send -u low "Forever Session Tracker" "Sessione pubblicata su Git/Vercel: ${SUMMARY:-OK}" || true
    fi
  fi
} >>"$LOG_FILE" 2>&1
