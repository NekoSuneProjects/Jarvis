#!/usr/bin/env bash
# Stops only the test copy started by start-jarvis.sh: its core, the UI and
# the flutter run that built it. An installed Jarvis is left alone.
cd "$(dirname "$0")"
ROOT="$(pwd)"
PIDFILE="$ROOT/.jarvis-test.pid"
stopped=0

echo "Stopping the Jarvis test core and UI..."
if [ -f "$PIDFILE" ]; then
  pid="$(cat "$PIDFILE")"
  if kill -0 "$pid" 2>/dev/null; then
    kill -TERM -- "-$pid" 2>/dev/null; sleep 1; kill -KILL -- "-$pid" 2>/dev/null
    echo "  stopped the core ($pid)"; stopped=1
  fi
  rm -f "$PIDFILE"
fi

# Anything left that runs from this folder.
for pid in $(pgrep -f "src/index.ts" 2>/dev/null); do
  [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" = "$ROOT" ] || continue
  kill "$pid" 2>/dev/null && { echo "  stopped core process $pid"; stopped=1; }
done
for pid in $(pgrep -f "$ROOT/apps/jarvis_ui/build/linux" 2>/dev/null); do
  kill "$pid" 2>/dev/null && { echo "  stopped the UI ($pid)"; stopped=1; }
done
for pid in $(pgrep -f "flutter_tools.*run -d linux" 2>/dev/null); do
  [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" = "$ROOT/apps/jarvis_ui" ] || continue
  kill "$pid" 2>/dev/null && { echo "  stopped flutter run ($pid)"; stopped=1; }
done
[ "$stopped" -eq 1 ] || echo "  nothing was running"

if (command -v ss >/dev/null && ss -ltn 2>/dev/null | grep -q ':3000 '); then
  echo "Port 3000 is still in use. That is probably an installed Jarvis, which this leaves running."
else
  echo "Jarvis is stopped."
fi
