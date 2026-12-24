#!/usr/bin/env bash
# Stages NekoSune Jarvis for Linux into a folder: the Core (dist, its runtime folders
# and Node), the Jarvis UI bundle, the launcher and the desktop installer.
# Build first: npm run build, npm run build:spicetify, flutter build linux --release.
# Copy production node_modules into <package>/core afterwards.
#
#   ./packaging/linux/stage.sh [package-folder]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PACKAGE="${1:-package}"
cd "$ROOT"

ARCH_DIR="$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')"
UI="apps/jarvis_ui/build/linux/${ARCH_DIR}/release/bundle"
[[ -x "$UI/nekosune_jarvis_ui" ]] || { echo "Build the Flutter Linux app first ($UI)." >&2; exit 1; }
[[ -f extensions/spicetify-jarvis/dist/jarvis.js ]] || { echo "Run npm run build:spicetify first." >&2; exit 1; }
[[ -e "$PACKAGE/core/.env" ]] && { echo "Use a clean staging folder so no private settings are included." >&2; exit 1; }

mkdir -p "$PACKAGE"
PACKAGE="$(cd "$PACKAGE" && pwd)"
mkdir -p "$PACKAGE"/{ui,runtime,logs,core/web,core/services/voice_satellite,core/extensions/spicetify-jarvis/dist}
cp -a "$UI/." "$PACKAGE/ui/"
cp -a dist "$PACKAGE/core/"
cp package.json .env.example packaging/desktop.mjs "$PACKAGE/core/"
# Folders the Core loads beside dist/ at run time.
cp -a games "$PACKAGE/core/"
# Ship the same project intro as Windows.
mkdir -p "$PACKAGE/core/default-sounds"
cp packaging/local-sounds/startup.mp3 "$PACKAGE/core/default-sounds/"
cp -a web/world "$PACKAGE/core/web/"
# The voice satellite: sources and sounds only, never a venv, models or caches.
(cd services/voice_satellite && find . -mindepth 1 -maxdepth 1 ! -name models ! -name .venv ! -name venv ! -name __pycache__ -exec cp -a {} "$PACKAGE/core/services/voice_satellite/" \;)
find "$PACKAGE/core/services" -name '__pycache__' -prune -exec rm -rf {} +
# Jarvis for Spotify (Spicetify): the built extension.
cp extensions/spicetify-jarvis/dist/jarvis.js "$PACKAGE/core/extensions/spicetify-jarvis/dist/"
cp extensions/spicetify-jarvis/package.json "$PACKAGE/core/extensions/spicetify-jarvis/"
# Node, so nothing needs installing to start Jarvis.
cp "$(command -v node)" "$PACKAGE/runtime/node"

cp packaging/linux/nekosune-jarvis packaging/linux/install.sh "$PACKAGE/"
chmod +x "$PACKAGE/nekosune-jarvis" "$PACKAGE/install.sh" "$PACKAGE/runtime/node" "$PACKAGE/ui/nekosune_jarvis_ui"

# The icon for the menu entry: the branding PNG when there is one, else the Windows icon's largest image.
if [[ -f assets/branding/png/jarvis-256.png ]]; then
  cp assets/branding/png/jarvis-256.png "$PACKAGE/jarvis.png"
elif python3 -c "import PIL" 2>/dev/null; then
  python3 - "$PACKAGE/jarvis.png" <<'PY'
import sys
from PIL import Image
icon = Image.open("apps/jarvis_ui/windows/runner/resources/app_icon.ico")
icon.size = max(icon.ico.sizes())
icon.save(sys.argv[1])
PY
fi
echo "Staged $PACKAGE"
