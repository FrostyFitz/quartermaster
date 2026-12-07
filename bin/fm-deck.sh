#!/usr/bin/env bash
# fm-deck.sh - start, stop and report the local Quartermaster deck.
#
# The deck (deck/) is a browser UI over this home's own records: it reads the
# backlog, fleet and inbox through the existing bin tools and writes only inbox
# notes. It is a user-run tool: no service is installed and nothing starts it
# for you. deck/README.md owns what it shows and how to develop it.
#
# Usage: fm-deck.sh start [--port N] [--host ADDR] [--no-token] [--public-host NAME]
#        fm-deck.sh stop
#        fm-deck.sh status
#
#   start   Install dependencies and build the UI when they are missing or older
#           than their sources (needs only Node 22.12+ and npm), then run the
#           server in the background for THIS home (FM_HOME) and print its URL.
#           Binds 127.0.0.1:4390 by default. A second `start` for the same home
#           reports the running deck instead of starting another.
#   stop    Stop this home's deck. Touches no other process.
#   status  Print running/stopped and the URL; exits 0 when running, 3 when not.
#
# A non-loopback --host is opt-in and the server refuses it unless DECK_TOKEN is
# set in the environment (a flag would show the token in a process listing);
# open the printed URL with ?token=<token> once and the browser remembers it.
# --no-token drops that requirement, only for a Tailscale --host (100.64.0.0/10
# or fd7a:115c:a1e0::/48): anyone on the tailnet can then use the deck.
#
# --public-host NAME also accepts that DNS name as the Host, for `tailscale serve
# --bg <port>` (HTTPS on the machine's ts.net name, proxied to the loopback bind),
# which phone push needs. It needs DECK_TOKEN too, or --no-token for a .ts.net name.
#
# Records, all under the home's state directory (docs/configuration.md owns it):
#   state/deck/pid   the server's process id
#   state/deck/url   the address it printed
#   state/deck/log   its output (the build log is state/deck/build.log)
#
# Test seam: FM_DECK_DIR_OVERRIDE points at a different deck directory.
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FM_ROOT="${FM_ROOT_OVERRIDE:-$(cd "$SCRIPT_DIR/.." && pwd)}"
FM_HOME="${FM_HOME:-${FM_ROOT_OVERRIDE:-$FM_ROOT}}"
STATE="${FM_STATE_OVERRIDE:-$FM_HOME/state}"
DECK_DIR="${FM_DECK_DIR_OVERRIDE:-$FM_ROOT/deck}"
RUN_DIR="$STATE/deck"
PID_FILE="$RUN_DIR/pid"
URL_FILE="$RUN_DIR/url"
LOG_FILE="$RUN_DIR/log"
BUILD_LOG="$RUN_DIR/build.log"

usage() {
  sed -n '2,/^set -u/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
}

die() {
  printf 'fm-deck: %s\n' "$*" >&2
  exit 1
}

# The recorded pid counts only while it is still this deck's server, so a pid
# the system has reused for something else is never signalled.
deck_pid() {
  local pid cmd
  [ -r "$PID_FILE" ] || return 1
  pid=$(head -1 "$PID_FILE" 2>/dev/null)
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  kill -0 "$pid" 2>/dev/null || return 1
  cmd=$(ps -p "$pid" -o command= 2>/dev/null) || return 1
  case "$cmd" in *server/main.mjs*) printf '%s\n' "$pid" ;; *) return 1 ;; esac
}

need_node() {
  command -v node >/dev/null 2>&1 || die "node not found; install Node 22.12 or newer"
  command -v npm >/dev/null 2>&1 || die "npm not found; install Node 22.12 or newer (it ships npm)"
  local major minor
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)
  minor=$(node -p 'process.versions.node.split(".")[1]' 2>/dev/null)
  case "$major" in ''|*[!0-9]*) die "cannot read the Node version" ;; esac
  if [ "$major" -lt 22 ] || { [ "$major" -eq 22 ] && [ "${minor:-0}" -lt 12 ]; }; then
    die "Node 22.12 or newer is required (found $(node -v))"
  fi
}

# Dependencies install when absent or when the lockfile is newer than the install.
ensure_deps() {
  if [ -d "$DECK_DIR/node_modules" ] && [ ! "$DECK_DIR/package-lock.json" -nt "$DECK_DIR/node_modules/.package-lock.json" ]; then
    return 0
  fi
  echo "fm-deck: installing dependencies (first start only, needs network)..."
  (cd "$DECK_DIR" && npm ci --no-audit --no-fund) >"$BUILD_LOG" 2>&1 || {
    tail -20 "$BUILD_LOG" >&2
    die "npm ci failed; full output in $BUILD_LOG"
  }
}

# Extension directories from config/deck-extensions.json, one per line (none when absent).
ext_dirs() {
  (cd "$DECK_DIR" && FM_HOME="$FM_HOME" node -e "import('./server/extensions.mjs').then(m => console.log(m.extensionDirs(process.env.FM_HOME).join('\\n')))") 2>/dev/null
}

# The UI rebuilds when it is absent, any source (or extension) is newer than the last build,
# or the set of extensions differs from the one built.
build_stale() {
  local built="$DECK_DIR/dist/index.html" dirs line extdirs=()
  [ -f "$built" ] || return 0
  dirs=$(ext_dirs)
  [ "$dirs" = "$(cat "$RUN_DIR/extensions.built" 2>/dev/null)" ] || return 0
  while IFS= read -r line; do [ -z "$line" ] || extdirs+=("$line"); done <<<"$dirs"
  [ -z "$(find "$DECK_DIR/src" "$DECK_DIR/public" "$DECK_DIR/index.html" "$DECK_DIR/vite.config.ts" "$DECK_DIR/package-lock.json" "$DECK_DIR/server/extensions.mjs" ${extdirs[@]+"${extdirs[@]}"} -newer "$built" -print -quit 2>/dev/null)" ] || return 0
  return 1
}

ensure_build() {
  build_stale || return 0
  [ -d "$DECK_DIR/src" ] || return 0
  echo "fm-deck: building the UI..."
  (cd "$DECK_DIR" && FM_HOME="$FM_HOME" npm run build) >>"$BUILD_LOG" 2>&1 || {
    tail -20 "$BUILD_LOG" >&2
    die "build failed; full output in $BUILD_LOG"
  }
  ext_dirs >"$RUN_DIR/extensions.built"
}

cmd_start() {
  local port="" host="" no_token=0 public_host=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --port) [ "$#" -ge 2 ] || die "--port needs a number"; port=$2; shift 2 ;;
      --host) [ "$#" -ge 2 ] || die "--host needs an address"; host=$2; shift 2 ;;
      --public-host) [ "$#" -ge 2 ] || die "--public-host needs a DNS name"; public_host=$2; shift 2 ;;
      --no-token) no_token=1; shift ;;
      -h|--help) usage; exit 0 ;;
      *) die "unknown option: $1 (see fm-deck.sh --help)" ;;
    esac
  done
  case "${port:-0}" in *[!0-9]*) die "--port must be a number" ;; esac

  mkdir -p "$RUN_DIR" || die "cannot create $RUN_DIR"
  local running
  if running=$(deck_pid); then
    echo "fm-deck: already running (pid $running) at $(cat "$URL_FILE" 2>/dev/null)"
    return 0
  fi
  [ -d "$DECK_DIR" ] || die "no deck directory at $DECK_DIR"
  need_node
  : >"$BUILD_LOG"
  ensure_deps
  ensure_build

  rm -f "$PID_FILE" "$URL_FILE"
  : >"$LOG_FILE"
  local args=()
  [ -n "$port" ] && args+=(--port "$port")
  [ -n "$host" ] && args+=(--host "$host")
  [ -n "$public_host" ] && args+=(--public-host "$public_host")
  [ "$no_token" = 1 ] && args+=(--no-token)
  (
    cd "$DECK_DIR" || exit 1
    FM_HOME="$FM_HOME" FM_ROOT_OVERRIDE="$FM_ROOT" nohup node server/main.mjs ${args[@]+"${args[@]}"} >>"$LOG_FILE" 2>&1 &
    echo $! >"$PID_FILE"
  )

  local _ url pid
  for _ in $(seq 1 100); do
    url=$(sed -n 's/^quartermaster deck listening on //p' "$LOG_FILE" | head -1)
    if [ -n "$url" ]; then
      printf '%s\n' "$url" >"$URL_FILE"
      echo "fm-deck: running at $url"
      return 0
    fi
    pid=$(head -1 "$PID_FILE" 2>/dev/null)
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      cat "$LOG_FILE" >&2
      rm -f "$PID_FILE"
      die "the server exited before it was ready"
    fi
    sleep 0.1
  done
  cat "$LOG_FILE" >&2
  die "the server did not report an address in time; see $LOG_FILE"
}

cmd_stop() {
  local pid _
  if ! pid=$(deck_pid); then
    rm -f "$PID_FILE" "$URL_FILE"
    echo "fm-deck: not running"
    return 0
  fi
  kill "$pid" 2>/dev/null
  for _ in $(seq 1 50); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  kill -0 "$pid" 2>/dev/null && die "pid $pid did not stop; stop it by hand"
  rm -f "$PID_FILE" "$URL_FILE"
  echo "fm-deck: stopped"
}

cmd_status() {
  local pid
  if pid=$(deck_pid); then
    echo "fm-deck: running (pid $pid) at $(cat "$URL_FILE" 2>/dev/null)"
    return 0
  fi
  echo "fm-deck: not running"
  return 3
}

case "${1:-}" in
  start) shift; cmd_start "$@" ;;
  stop) shift; [ "$#" -eq 0 ] || die "stop takes no arguments"; cmd_stop ;;
  status) shift; [ "$#" -eq 0 ] || die "status takes no arguments"; cmd_status ;;
  -h|--help|help) usage ;;
  *) usage >&2; exit 2 ;;
esac
