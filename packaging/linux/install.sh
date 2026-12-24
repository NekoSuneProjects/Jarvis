#!/usr/bin/env bash
# Adds NekoSune Jarvis to your applications menu (for your user only, no sudo),
# pointing at this folder. Run it again after moving the folder.
#   ./install.sh             add the menu entry
#   ./install.sh --uninstall remove it (this folder and its data stay)
set -euo pipefail
HERE="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
# Named after the app id (apps/jarvis_ui/linux/CMakeLists.txt), so Wayland taskbars show its icon.
ENTRY="$APPS/com.nekosuneprojects.jarvis.desktop"

if [[ "${1:-}" == "--uninstall" ]]; then
  rm -f "$ENTRY" "$APPS/nekosune-jarvis.desktop"
  echo "Removed the menu entry. Delete $HERE to remove Jarvis and its data."
  exit 0
fi

mkdir -p "$APPS"
ICON_LINE=""
[[ -f "$HERE/jarvis.png" ]] && ICON_LINE="Icon=$HERE/jarvis.png"
cat > "$ENTRY" <<EOF
[Desktop Entry]
Type=Application
Name=NekoSune Jarvis
Comment=Self-hosted AI assistant
Exec="$HERE/nekosune-jarvis"
Path=$HERE
$ICON_LINE
Terminal=false
Categories=Utility;
StartupWMClass=com.nekosuneprojects.jarvis
EOF
chmod +x "$ENTRY"
command -v update-desktop-database >/dev/null && update-desktop-database "$APPS" >/dev/null 2>&1 || true
echo "Added NekoSune Jarvis to your applications menu."
