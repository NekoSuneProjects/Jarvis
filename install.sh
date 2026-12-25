#!/usr/bin/env bash
# Installs what Jarvis needs to run from source on Linux, then the project's
# own packages. Anything already installed is left as it is.
#   Node.js 24, Git, Python 3 with venv (local speech), the GTK/GStreamer
#   build libraries and Flutter 3.38.9 (the UI), and optionally Ollama.
set -euo pipefail
cd "$(dirname "$0")"

FLUTTER_VERSION=3.38.9
FLUTTER_DIR="${FLUTTER_DIR:-$HOME/flutter}"
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO="sudo"
have() { command -v "$1" >/dev/null 2>&1; }

if have apt-get; then
  echo "Installing system packages (apt)..."
  $SUDO apt-get update
  $SUDO apt-get install -y --no-install-recommends curl ca-certificates git unzip xz-utils zip \
    python3 python3-venv python3-pip clang cmake ninja-build pkg-config libgtk-3-dev liblzma-dev \
    libstdc++-12-dev libunwind-dev libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev gstreamer1.0-plugins-good
elif have dnf; then
  echo "Installing system packages (dnf)..."
  $SUDO dnf install -y curl git unzip xz zip python3 python3-pip clang cmake ninja-build pkgconf-pkg-config \
    gtk3-devel xz-devel libunwind-devel gstreamer1-devel gstreamer1-plugins-base-devel gstreamer1-plugins-good
elif have pacman; then
  echo "Installing system packages (pacman)..."
  $SUDO pacman -Sy --needed --noconfirm curl git unzip xz zip python python-pip clang cmake ninja pkgconf \
    gtk3 libunwind gstreamer gst-plugins-base gst-plugins-good
else
  echo "Unknown package manager. Install by hand: git, curl, python3 (with venv), clang, cmake, ninja,"
  echo "pkg-config, GTK 3 and GStreamer development files, then run this again."
fi

# ---- Node.js (20 or newer; 24 is what releases use)
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if ! have node || [ "$(node_major)" -lt 20 ]; then
  echo "Installing Node.js 24..."
  if have apt-get; then
    curl -fsSL https://deb.nodesource.com/setup_24.x | $SUDO -E bash -
    $SUDO apt-get install -y nodejs
  elif have dnf; then
    curl -fsSL https://rpm.nodesource.com/setup_24.x | $SUDO bash -
    $SUDO dnf install -y nodejs
  elif have pacman; then
    $SUDO pacman -S --needed --noconfirm nodejs npm
  else
    echo "Install Node.js 20 or newer from https://nodejs.org, then run this again."; exit 1
  fi
else
  echo "Node.js $(node -v) is already installed."
fi

# ---- Flutter, at the version CI uses
if ! have flutter; then
  if [ ! -x "$FLUTTER_DIR/bin/flutter" ]; then
    echo "Downloading Flutter $FLUTTER_VERSION to $FLUTTER_DIR ..."
    git clone -b "$FLUTTER_VERSION" --depth 1 https://github.com/flutter/flutter.git "$FLUTTER_DIR"
  fi
  export PATH="$PATH:$FLUTTER_DIR/bin"
  for rc in "$HOME/.bashrc" "$HOME/.profile"; do
    [ -f "$rc" ] && ! grep -q "$FLUTTER_DIR/bin" "$rc" && echo "export PATH=\"\$PATH:$FLUTTER_DIR/bin\"" >> "$rc"
  done
else
  echo "Flutter is already installed."
fi

# ---- Ollama, the local AI (optional)
if ! have ollama; then
  read -r -p "Install Ollama (local AI)? [y/N] " answer || answer=n
  if [[ "$answer" =~ ^[Yy]$ ]]; then curl -fsSL https://ollama.com/install.sh | sh; fi
else
  echo "Ollama is already installed."
fi

echo
echo "Installing the core's packages..."
npm install
[ -f .env ] || { [ -f .env.example ] && cp .env.example .env; }

echo
echo "Getting the UI's packages..."
flutter config --enable-linux-desktop >/dev/null
(cd apps/jarvis_ui && flutter pub get)

echo
flutter doctor || true
chmod +x start-jarvis.sh stop-jarvis.sh 2>/dev/null || true
echo
echo "Done. Run ./start-jarvis.sh to start Jarvis. If Flutter was just installed,"
echo "open a new terminal first (or run: export PATH=\"\$PATH:$FLUTTER_DIR/bin\")."
