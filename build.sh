#!/usr/bin/env bash
# Builds the Jarvis app (UI) for testing and checks the core's code.
# start-jarvis.sh then runs what this builds, without building again.
set -euo pipefail
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js is not installed. Run ./install.sh first."; exit 1; }
command -v flutter >/dev/null || { [ -x "$HOME/flutter/bin/flutter" ] && export PATH="$PATH:$HOME/flutter/bin"; }
command -v flutter >/dev/null || { echo "Flutter is not installed. Run ./install.sh first."; exit 1; }

[ -d node_modules ] || { echo "Installing core packages..."; npm install; }
echo "Checking the core's code..."
npx tsc --noEmit -p .

echo "Building the UI (release)..."
(cd apps/jarvis_ui && flutter build linux --release)

echo
echo "Built apps/jarvis_ui/build/linux/x64/release/bundle/nekosune_jarvis_ui"
echo "Run ./start-jarvis.sh to start Jarvis."
