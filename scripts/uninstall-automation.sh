#!/usr/bin/env bash
set -euo pipefail

SYSTEMD_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

systemctl --user disable --now fst-sync.path 2>/dev/null || true
systemctl --user stop fst-sync.service 2>/dev/null || true

rm -f "$SYSTEMD_DIR/fst-sync.path" "$SYSTEMD_DIR/fst-sync.service"
systemctl --user daemon-reload

echo "Automazione fst-sync rimossa."
