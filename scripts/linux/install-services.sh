#!/usr/bin/env bash
# Installs Jarvis (and optionally the voice satellite) as systemd services that start at
# boot, restart if they crash, and are restarted by the watchdog if they hang.
# For Raspberry Pi OS, Debian, Ubuntu and other systemd Linux systems.
#
#   sudo ./scripts/linux/install-services.sh              # the Core
#   sudo ./scripts/linux/install-services.sh --satellite  # the Core and the satellite
#   sudo ./scripts/linux/install-services.sh --satellite-only --satellite-args "--core-url http://192.168.1.10:3000"
#   sudo ./scripts/linux/install-services.sh --uninstall
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN_USER="${SUDO_USER:-$(id -un)}"
CORE=1
SATELLITE=0
SATELLITE_ARGS="--download-models"
UNINSTALL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --satellite) SATELLITE=1 ;;
    --satellite-only) SATELLITE=1; CORE=0 ;;
    --satellite-args) SATELLITE_ARGS="$2"; shift ;;
    --user) RUN_USER="$2"; shift ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

if [[ $EUID -ne 0 ]]; then
  echo "Run this with sudo." >&2
  exit 1
fi

if [[ $UNINSTALL -eq 1 ]]; then
  for unit in nekosune-jarvis nekosune-jarvis-satellite; do
    systemctl disable --now "$unit" 2>/dev/null || true
    rm -f "/etc/systemd/system/$unit.service"
  done
  systemctl daemon-reload
  echo "Removed the Jarvis services."
  exit 0
fi

HOME_DIR="$(getent passwd "$RUN_USER" | cut -d: -f6)"
NODE="$(command -v node || true)"

if [[ $CORE -eq 1 ]]; then
  if [[ -z "$NODE" ]]; then
    echo "Node.js 20 or newer is needed: https://nodejs.org (or: sudo apt install nodejs)" >&2
    exit 1
  fi
  if [[ ! -f "$ROOT/dist/index.js" ]]; then
    echo "Building Jarvis first..."
    sudo -u "$RUN_USER" bash -c "cd '$ROOT' && npm ci && npm run build"
  fi
  cat > /etc/systemd/system/nekosune-jarvis.service <<UNIT
[Unit]
Description=NekoSune Jarvis Core
After=network-online.target
Wants=network-online.target

[Service]
Type=notify
NotifyAccess=all
User=$RUN_USER
WorkingDirectory=$ROOT
EnvironmentFile=-$ROOT/.env
Environment=NODE_ENV=production
Environment=JARVIS_HEADLESS=true
ExecStart=$NODE $ROOT/dist/index.js
Restart=always
RestartSec=5
# Restarted if it stops answering for this long (Jarvis pings every half of it).
WatchdogSec=60
TimeoutStartSec=120

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --now nekosune-jarvis
  echo "Jarvis Core installed: systemctl status nekosune-jarvis, journalctl -u nekosune-jarvis -f"
fi

if [[ $SATELLITE -eq 1 ]]; then
  SAT="$ROOT/services/voice_satellite"
  if [[ ! -x "$SAT/.venv/bin/python" ]]; then
    echo "Setting up the satellite's Python environment..."
    sudo -u "$RUN_USER" bash -c "cd '$SAT' && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"
  fi
  cat > /etc/systemd/system/nekosune-jarvis-satellite.service <<UNIT
[Unit]
Description=NekoSune Jarvis voice satellite
After=network-online.target sound.target $( [[ $CORE -eq 1 ]] && echo nekosune-jarvis.service )
Wants=network-online.target

[Service]
User=$RUN_USER
WorkingDirectory=$SAT
EnvironmentFile=-$ROOT/.env
# Lets the satellite use the user's sound server (PipeWire or PulseAudio).
Environment=XDG_RUNTIME_DIR=/run/user/$(id -u "$RUN_USER")
Environment=HOME=$HOME_DIR
ExecStart=$SAT/.venv/bin/python $SAT/satellite.py $SATELLITE_ARGS
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
  usermod -aG audio "$RUN_USER" || true
  # Keeps the user's sound server running without anyone signed in.
  loginctl enable-linger "$RUN_USER" || true
  systemctl daemon-reload
  systemctl enable --now nekosune-jarvis-satellite
  echo "Satellite installed: systemctl status nekosune-jarvis-satellite, journalctl -u nekosune-jarvis-satellite -f"
fi
