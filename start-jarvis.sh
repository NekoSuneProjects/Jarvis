#!/usr/bin/env bash
# Starts Jarvis from source for testing: the core in the background (restarted
# when it asks to, after a settings change), then the UI. Closing the UI stops
# the core. Logs go to logs/test-core.log. Stop it any time with ./stop-jarvis.sh.
set -uo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
PIDFILE="$ROOT/.jarvis-test.pid"
have() { command -v "$1" >/dev/null 2>&1; }

have node || { echo "Node.js is not installed. Run ./install.sh first."; exit 1; }
UI="$ROOT/apps/jarvis_ui/build/linux/x64/release/bundle/nekosune_jarvis_ui"
[ -x "$UI" ] || { echo "The UI is not built yet. Run ./build.sh first, then this again."; exit 1; }
if [ -n "$(find apps/jarvis_ui/lib -type f -newer "$UI" -print -quit)" ]; then
  echo "Note: the UI code changed since the last build. Run ./build.sh to see the changes."
fi
[ -d node_modules ] || { echo "Installing core packages..."; npm install || exit 1; }
[ -f .env ] || { [ -f .env.example ] && cp .env.example .env; }

if (have ss && ss -ltn 2>/dev/null | grep -q ':3000 ') || (have lsof && lsof -iTCP:3000 -sTCP:LISTEN >/dev/null 2>&1); then
  echo "Port 3000 is already in use, most likely by the installed Jarvis or an earlier test run."
  echo "Stop it (./stop-jarvis.sh for a test run), then run this again."
  exit 1
fi

mkdir -p logs
echo "Starting the core (log: logs/test-core.log)..."
# Its own process group, so stopping it also stops everything it started.
setsid bash -c '
  export JARVIS_SUPERVISED=1
  while true; do
    node --import tsx src/index.ts
    code=$?
    [ "$code" -eq 75 ] || { echo "The core stopped (exit code $code)."; exit "$code"; }
    echo "Restarting the core..."
  done' >>logs/test-core.log 2>&1 &
CORE=$!
echo "$CORE" > "$PIDFILE"

stop_core() {
  kill -TERM -- "-$CORE" 2>/dev/null
  sleep 1
  kill -KILL -- "-$CORE" 2>/dev/null
  rm -f "$PIDFILE"
}
trap 'echo; echo "Stopping the core..."; stop_core; exit 0' INT TERM

echo "Waiting for the core to answer on http://127.0.0.1:3000 ..."
for i in $(seq 1 120); do
  curl -sf -o /dev/null http://127.0.0.1:3000/health && break
  if ! kill -0 "$CORE" 2>/dev/null; then echo "The core did not start:"; tail -20 logs/test-core.log; rm -f "$PIDFILE"; exit 1; fi
  [ "$i" -eq 120 ] && { echo "The core did not answer. See logs/test-core.log."; stop_core; exit 1; }
  sleep 1
done

echo "Core is up. Starting the UI..."
"$UI"

echo "UI closed. Stopping the core..."
stop_core
