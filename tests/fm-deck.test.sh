#!/usr/bin/env bash
# tests/fm-deck.test.sh - bin/fm-deck.sh start, stop and status.
#
# Runs against a stub deck directory (FM_DECK_DIR_OVERRIDE) with a stub server and a
# stub npm, so it needs no network and no real build. It pins the lifecycle
# contract: the server runs for one home and reports its address, a second start
# reports instead of starting another, stop touches only the deck's own process,
# and the dependency install and UI build run only when they are missing or stale.
set -euo pipefail

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

command -v node >/dev/null 2>&1 || { echo "skip: node not found"; exit 0; }
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=12)?0:1)' \
  || { echo "skip: node 22.12 or newer required"; exit 0; }

TMP_ROOT=$(fm_test_tmproot fm-deck)
DECK_BIN="$ROOT/bin/fm-deck.sh"

STARTED=()
cleanup_servers() {
  local pid
  for pid in ${STARTED[@]+"${STARTED[@]}"}; do kill "$pid" 2>/dev/null || true; done
  fm_test_cleanup
}
trap cleanup_servers EXIT

# make_deck <name> [server-body]: a stub deck dir whose server prints the line the
# real one prints (with its own argv so flag passthrough is observable).
make_deck() {
  local deck="$TMP_ROOT/$1/deck"
  mkdir -p "$deck/server" "$deck/src" "$deck/dist" "$deck/node_modules"
  printf '{}\n' >"$deck/package-lock.json"
  printf '<!doctype html>\n' >"$deck/dist/index.html"
  : >"$deck/src/app.tsx"
  : >"$deck/index.html"
  : >"$deck/vite.config.ts"
  # Make the install and the build look newer than every source.
  sleep 1
  : >"$deck/node_modules/.package-lock.json"
  : >"$deck/dist/index.html"
  cat >"$deck/server/main.mjs" <<'JS'
const args = process.argv.slice(2).join(' ');
console.log(`quartermaster deck listening on http://127.0.0.1:${process.env.TEST_PORT ?? 4390}/ args=[${args}] home=${process.env.FM_HOME}`);
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
JS
  printf '%s\n' "$deck"
}

make_home() {
  mkdir -p "$TMP_ROOT/$1/home/state"
  printf '%s\n' "$TMP_ROOT/$1/home"
}

# A stub npm that records how it was called and fakes the build output.
make_npm() {
  local fakebin
  fakebin=$(fm_fakebin "$TMP_ROOT/$1")
  cat >"$fakebin/npm" <<SH
#!/usr/bin/env bash
echo "\$*" >>"$TMP_ROOT/$1/npm.log"
case "\$1" in
  ci) mkdir -p node_modules; : >node_modules/.package-lock.json ;;
  run) mkdir -p dist; : >dist/index.html ;;
esac
exit 0
SH
  chmod +x "$fakebin/npm"
  printf '%s\n' "$fakebin"
}

deck() {  # <home> <deckdir> <args...>
  local home=$1 dir=$2
  shift 2
  FM_HOME="$home" FM_DECK_DIR_OVERRIDE="$dir" "$DECK_BIN" "$@"
}

# --- lifecycle --------------------------------------------------------------

d=$(make_deck life)
home=$(make_home life)

rc=0
out=$(deck "$home" "$d" status) || rc=$?
expect_code 3 "$rc" "status of a stopped deck"
assert_contains "$out" "not running" "status names the stopped deck"

out=$(deck "$home" "$d" start --port 4555) || fail "start failed: $out"
assert_contains "$out" "running at http://127.0.0.1:" "start prints the address"
pid=$(cat "$home/state/deck/pid")
STARTED+=("$pid")
assert_grep "args=[--port 4555]" "$home/state/deck/log" "--port reaches the server"
assert_grep "home=$home" "$home/state/deck/log" "the server runs for this home"
assert_present "$home/state/deck/url" "the address is recorded"

out=$(deck "$home" "$d" start) || fail "second start failed"
assert_contains "$out" "already running (pid $pid)" "a second start reports the running deck"
assert_equals "$pid" "$(cat "$home/state/deck/pid")" "a second start keeps the same server"

out=$(deck "$home" "$d" status) || fail "status of a running deck should exit 0"
assert_contains "$out" "running (pid $pid)" "status reports the pid"

out=$(deck "$home" "$d" stop) || fail "stop failed"
assert_contains "$out" "stopped" "stop reports it"
kill -0 "$pid" 2>/dev/null && fail "the server survived stop"
assert_absent "$home/state/deck/pid" "stop clears the pid record"
rc=0
deck "$home" "$d" status >/dev/null || rc=$?
expect_code 3 "$rc" "status after stop"
pass "start, repeat start, status and stop follow the lifecycle contract"

# --- stop never signals a process it does not own ---------------------------

home=$(make_home stale)
d=$(make_deck stale)
mkdir -p "$home/state/deck"
sleep 300 &
bystander=$!
STARTED+=("$bystander")
echo "$bystander" >"$home/state/deck/pid"
out=$(deck "$home" "$d" stop) || fail "stop with a stale pid failed"
assert_contains "$out" "not running" "a pid that is not the deck's server does not count"
kill -0 "$bystander" 2>/dev/null || fail "stop killed an unrelated process"
pass "stop leaves an unrelated process alone"

# --- a server that cannot start is reported, not hidden ---------------------

d=$(make_deck broken)
home=$(make_home broken)
printf 'console.error("refusing to bind: no token"); process.exit(1);\n' >"$d/server/main.mjs"
rc=0
out=$(deck "$home" "$d" start 2>&1) || rc=$?
expect_code 1 "$rc" "a server that exits at startup"
assert_contains "$out" "refusing to bind: no token" "the server's own reason is shown"
assert_contains "$out" "exited before it was ready" "start names the failure"
assert_absent "$home/state/deck/pid" "no pid is recorded for a dead server"
pass "a server that exits at startup fails start with its own message"

# --- install and build happen only when needed ------------------------------

d=$(make_deck build)
home=$(make_home build)
fakebin=$(make_npm build)
rm -rf "$d/dist" "$d/node_modules"
PATH="$fakebin:$PATH" deck "$home" "$d" start >/dev/null || fail "first start with missing build failed"
STARTED+=("$(cat "$home/state/deck/pid")")
assert_grep "ci --no-audit --no-fund" "$TMP_ROOT/build/npm.log" "a missing install runs npm ci"
assert_grep "run build" "$TMP_ROOT/build/npm.log" "a missing UI is built"
deck "$home" "$d" stop >/dev/null
: >"$TMP_ROOT/build/npm.log"
PATH="$fakebin:$PATH" deck "$home" "$d" start >/dev/null || fail "restart failed"
STARTED+=("$(cat "$home/state/deck/pid")")
[ ! -s "$TMP_ROOT/build/npm.log" ] || fail "a fresh install and build must not run npm again: $(cat "$TMP_ROOT/build/npm.log")"
deck "$home" "$d" stop >/dev/null
sleep 1
: >"$d/src/app.tsx"
PATH="$fakebin:$PATH" deck "$home" "$d" start >/dev/null || fail "start after a source change failed"
STARTED+=("$(cat "$home/state/deck/pid")")
assert_grep "run build" "$TMP_ROOT/build/npm.log" "a source newer than the build triggers a rebuild"
assert_no_grep "ci --no-audit" "$TMP_ROOT/build/npm.log" "a source change alone does not reinstall"
deck "$home" "$d" stop >/dev/null
pass "dependencies install and the UI builds only when missing or stale"

# The stale check must work on the system bash (3.2 on macOS: no mapfile, empty arrays unbound).
if [ -x /bin/bash ]; then
  : >"$TMP_ROOT/build/npm.log"
  sleep 1
  : >"$d/src/app.tsx"
  FM_HOME="$home" FM_DECK_DIR_OVERRIDE="$d" PATH="$fakebin:$PATH" /bin/bash "$DECK_BIN" start >"$TMP_ROOT/build/sys.out" 2>&1 || fail "start under /bin/bash failed"
  STARTED+=("$(cat "$home/state/deck/pid")")
  assert_no_grep "mapfile" "$TMP_ROOT/build/sys.out" "the stale check avoids mapfile"
  assert_grep "run build" "$TMP_ROOT/build/npm.log" "a newer source rebuilds under /bin/bash with no extensions"
  deck "$home" "$d" stop >/dev/null
  pass "the rebuild check works under the system bash"
fi

# --- arguments ---------------------------------------------------------------

rc=0
deck "$home" "$d" start --port abc >/dev/null 2>&1 || rc=$?
expect_code 1 "$rc" "a non-numeric port"
rc=0
deck "$home" "$d" frobnicate >/dev/null 2>&1 || rc=$?
expect_code 2 "$rc" "an unknown command"
help=$(deck "$home" "$d" --help)
assert_contains "$help" "Usage: fm-deck.sh start" "help describes start"
assert_contains "$help" "DECK_TOKEN" "help names the token rule for non-loopback binds"
pass "bad arguments are refused and help is available"
