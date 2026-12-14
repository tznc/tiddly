#!/usr/bin/env bash
# Runs a real, headless Anki with AnkiConnect for local checks. See README.md.
# Usage: real-anki.sh [smoke|start|stop|setup]   (default: smoke)
set -euo pipefail

ANKI_VERSION="26.11"
ANKICONNECT_REV="7c7ffb33a49432cabeb256b8ec627759e7cc4437"
ANKICONNECT_REPO="https://github.com/FooSoft/anki-connect"

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
dir="${TIDDLY_ANKI_DIR:-$here/../.anki}"
port="${TIDDLY_ANKI_PORT:-8765}"
venv="$dir/venv"
addon="$dir/anki-connect"
base="$dir/base"
pid_file="$dir/anki.pid"
log="$dir/anki.log"

rpc() {
  curl -sf -m 5 -X POST "http://127.0.0.1:$port/api/v1" \
    -H 'Content-Type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$1\",\"params\":{}}"
}

setup() {
  mkdir -p "$dir"
  if [[ ! -x "$venv/bin/anki" ]] || [[ "$("$venv/bin/python" -I -c 'import anki.buildinfo as b; print(b.version)')" != "$ANKI_VERSION" ]]; then
    python3 -m venv "$venv"
    "$venv/bin/pip" install -q "aqt[qt6]==$ANKI_VERSION"
  fi
  if [[ "$(git -C "$addon" rev-parse HEAD 2>/dev/null)" != "$ANKICONNECT_REV" ]]; then
    rm -rf "$addon"
    git clone -q "$ANKICONNECT_REPO" "$addon"
    git -C "$addon" checkout -q "$ANKICONNECT_REV"
  fi
}

start() {
  if rpc profiles.getActive >/dev/null 2>&1; then
    echo "Something already answers on port $port (your own Anki?). Set TIDDLY_ANKI_PORT to a free port." >&2
    exit 1
  fi
  setup
  "$venv/bin/python" "$here/seed.py" "$base" "$addon/plugin" "$port"
  # Root cannot run Chromium's sandbox; QtWebEngine needs it off there.
  local flags=""
  [[ "$(id -u)" == 0 ]] && flags="--no-sandbox"
  QT_QPA_PLATFORM=offscreen QTWEBENGINE_CHROMIUM_FLAGS="$flags" \
    nohup "$venv/bin/anki" -b "$base" -p tiddly-e2e >"$log" 2>&1 &
  echo $! >"$pid_file"
  for _ in $(seq 1 60); do
    if rpc profiles.getActive >/dev/null 2>&1; then
      echo "Anki $ANKI_VERSION with AnkiConnect is up: http://127.0.0.1:$port/api/v1 (log: $log)"
      return 0
    fi
    sleep 1
  done
  echo "Anki did not answer on port $port within 60s. Log: $log" >&2
  tail -20 "$log" >&2
  stop
  exit 1
}

stop() {
  [[ -f "$pid_file" ]] || return 0
  local pid
  pid="$(cat "$pid_file")"
  rpc application.exit >/dev/null 2>&1 || true
  for _ in $(seq 1 15); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  kill "$pid" 2>/dev/null || true
  rm -f "$pid_file"
}

smoke() {
  start
  trap stop EXIT
  "$venv/bin/python" "$here/smoke.py" "$port"
}

case "${1:-smoke}" in
  setup) setup ;;
  start) start ;;
  stop) stop ;;
  smoke) smoke ;;
  *) echo "Usage: $0 [smoke|start|stop|setup]" >&2; exit 2 ;;
esac
