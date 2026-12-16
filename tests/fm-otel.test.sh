#!/usr/bin/env bash
# tests/fm-otel.test.sh - the opt-in OpenTelemetry fleet metrics (bin/fm-otel.sh).
#
# Behavior only: the real script runs against a case home with a stub `curl` on
# PATH as the sender, and the payload the stub received is decoded with jq. The
# sample fleet ledger below is the input; the expected counts and durations are
# worked out by hand from it. docs/configuration.md owns the setup contract.
#
# Contract these tests pin (the spec's metric table plus these choices):
#   - `fm-otel.sh emit | status | worker-env <project> <kind>`; the sender is
#     `curl ... --max-time N ... @<body-file> <endpoint>/v1/metrics` with request
#     headers read from curl's stdin config (`-K -`), never from argv.
#   - Payload is OTLP JSON: counters and gauges carry `asInt`, histograms carry
#     `count`, `sum`, `bucketCounts` and `explicitBounds`; every attribute value is
#     a `stringValue`; a null ledger project is labelled `none`.
#   - Test seams: FM_OTEL_NOW (epoch seconds), FM_OTEL_REFRESH_SECS (default 60)
#     and FM_OTEL_RETRY_SECS (default 60).
set -u

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TMP_ROOT=$(fm_test_tmproot fm-otel)
export LC_ALL=C

# One ledger line per task event, in append order. Tasks: sentinel-t1 and
# sentinel-t2 are ship tasks in projalpha, sentinel-t3 a scout in projbeta,
# sentinel-t4 a secondmate with no project. "SENTINEL" must never reach a payload.
SAMPLE="$TMP_ROOT/sample-ledger.jsonl"
cat > "$SAMPLE" <<'EOF'
{"v":1,"ts":1000000,"event":"task.dispatched","task":"sentinel-t1","kind":"ship","project":"projalpha","harness":"claude","model":null}
{"v":1,"ts":1000010,"event":"task.dispatched","task":"sentinel-t2","kind":"ship","project":"projalpha","harness":"claude","model":null}
{"v":1,"ts":1000020,"event":"task.dispatched","task":"sentinel-t3","kind":"scout","project":"projbeta","harness":"claude","model":null}
{"v":1,"ts":1000030,"event":"task.dispatched","task":"sentinel-t4","kind":"secondmate","project":null,"harness":"claude","model":null}
{"v":1,"ts":1000040,"event":"task.status","task":"sentinel-t1","state":"needs-decision","key":"spec-approval","text":" spec ready SENTINELTEXT"}
{"v":1,"ts":1000050,"event":"task.status","task":"sentinel-t2","state":"needs-decision","key":"nm-run7-review","text":" ask-user findings=f1,f2,f3 file=/x/SENTINELPATH"}
{"v":1,"ts":1000055,"event":"task.status","task":"sentinel-t3","state":"needs-decision","key":"tests-approval","text":" tests ready"}
{"v":1,"ts":1000058,"event":"task.status","task":"sentinel-t4","state":"needs-decision","key":null,"text":" unkeyed question"}
{"v":1,"ts":1000060,"event":"task.status","task":"sentinel-t2","state":"needs-decision","key":"sync-q","text":" some other question"}
{"v":1,"ts":1000090,"event":"task.status","task":"sentinel-t2","state":"resolved","key":"sync-q","text":" answered"}
{"v":1,"ts":1000150,"event":"task.status","task":"sentinel-t1","state":"resolved","key":"spec-approval","text":" approved"}
{"v":1,"ts":1000160,"event":"task.status","task":"sentinel-t2","state":"failed","key":null,"text":" gave up"}
{"v":1,"ts":1000170,"event":"task.status","task":"sentinel-t1","state":"done","key":null,"text":" PR https://example.invalid/SENTINELPR/pull/1 checks green"}
{"v":1,"ts":1000180,"event":"task.status","task":"sentinel-t1","state":"done","key":null,"text":" PR https://example.invalid/SENTINELPR/pull/1 checks green again"}
{"v":1,"ts":1000190,"event":"task.status","task":"sentinel-t3","state":"done","key":null,"text":" report written"}
{"v":1,"ts":1000300,"event":"task.pr_ready","task":"sentinel-t1","pr":"https://example.invalid/SENTINELPR/pull/1"}
{"v":1,"ts":1000420,"event":"task.merged","task":"sentinel-t1","via":"pr","pr":"https://example.invalid/SENTINELPR/pull/1"}
{"v":1,"ts":1000500,"event":"task.merged","task":"sentinel-t3","via":"local"}
{"v":1,"ts":1000650,"event":"task.status","task":"sentinel-t2","state":"resolved","key":"nm-run7-review","text":" fixed"}
{"v":1,"ts":1000700,"event":"task.status","task":"sentinel-t4","state":"resolved","key":null,"text":" unkeyed answer"}
{"v":1,"ts":1100055,"event":"task.status","task":"sentinel-t3","state":"resolved","key":"tests-approval","text":" approved"}
{"v":1,"ts":1100100,"event":"task.cleaned_up","task":"sentinel-t1"}
EOF
FIRST_BATCH_END=12   # lines 1-12 first, the rest second: pairings cross the split

BASE_PATH=$PATH

# Stub sender. Records argv, the stdin config and the posted body per call.
# FM_FAKE_CURL_EXIT forces an exit code; FM_FAKE_CURL_SLEEP=N behaves like a
# server slower than --max-time (exit 28 when N exceeds it); FM_FAKE_CURL_HANG=N
# really sleeps N seconds and ignores --max-time.
make_curl_stub() {  # <dir>
  mkdir -p "$1"
  cat > "$1/curl" <<'SH'
#!/usr/bin/env bash
dir=${FM_FAKE_CURL_DIR:?}
n=$(( $(cat "$dir/n" 2>/dev/null || echo 0) + 1 ))
printf '%s\n' "$n" > "$dir/n"
printf '%s\n' "$@" > "$dir/argv.$n"
cat > "$dir/stdin.$n"
maxt=
prev=
for a in "$@"; do
  case "$a" in @*) cp "${a#@}" "$dir/body.$n" ;; esac
  [ "$prev" = --max-time ] && maxt=$a
  prev=$a
done
[ -z "${FM_FAKE_CURL_HANG:-}" ] || sleep "$FM_FAKE_CURL_HANG"
if [ -n "${FM_FAKE_CURL_SLEEP:-}" ] && [ "$FM_FAKE_CURL_SLEEP" -gt "${maxt:-999999}" ]; then exit 28; fi
exit "${FM_FAKE_CURL_EXIT:-0}"
SH
  chmod +x "$1/curl"
}

# Sets HOME_DIR STATE_DIR FAKEBIN CURL_DIR OTEL_ENV for one isolated case.
make_case() {  # <name> [ledger-flag: on|off]
  local dir="$TMP_ROOT/$1"
  HOME_DIR="$dir/qm-home-$1"
  STATE_DIR="$HOME_DIR/state"
  CURL_DIR="$dir/curl"
  FAKEBIN="$dir/fakebin"
  mkdir -p "$HOME_DIR/data" "$HOME_DIR/config" "$STATE_DIR" "$HOME_DIR/user-home" "$CURL_DIR"
  make_curl_stub "$FAKEBIN"
  [ "${2:-on}" = off ] || : > "$HOME_DIR/config/fleet-ledger"
  OTEL_ENV=(OTEL_EXPORTER_OTLP_ENDPOINT=http://collector.invalid:4318)
  NOW=1200000
}

ledger_append() {  # <first-line> <last-line> of the sample
  sed -n "$1,$2p" "$SAMPLE" >> "$STATE_DIR/fleet-ledger.jsonl"
}

# Run one real command in the case home under a cleared environment.
in_home() {  # <command...>
  env -i PATH="${OTEL_PATH:-$FAKEBIN:$BASE_PATH}" HOME="$HOME_DIR/user-home" \
    FM_ROOT_OVERRIDE='' FM_HOME="$HOME_DIR" FM_STATE_OVERRIDE="$STATE_DIR" \
    FM_CONFIG_OVERRIDE="$HOME_DIR/config" FM_DATA_OVERRIDE="$HOME_DIR/data" \
    FM_OTEL_NOW="$NOW" FM_FAKE_CURL_DIR="$CURL_DIR" \
    ${OTEL_ENV[@]+"${OTEL_ENV[@]}"} ${EXTRA_ENV[@]+"${EXTRA_ENV[@]}"} \
    "$@" </dev/null
}
run_otel() { in_home "$ROOT/bin/fm-otel.sh" "$@"; }
EXTRA_ENV=()
OTEL_ENV=()

calls() { cat "$CURL_DIR/n" 2>/dev/null || echo 0; }

# One line per data point: "<k=v,k=v sorted> <value>"; histograms print "<count> <sum>".
points() {  # <body> <metric>
  jq -r --arg m "$2" '
    .resourceMetrics[].scopeMetrics[].metrics[] | select(.name == $m)
    | (.sum // .gauge // .histogram).dataPoints[]
    | ((.attributes | map("\(.key)=\(.value.stringValue)") | sort | join(","))
       + " " + (if .bucketCounts then "\(.count) \(.sum)" else "\(.asInt)" end))' "$1" | sort
}

# Total a counter across several bodies.
total() {  # <metric> <body...>
  local m=$1 f
  shift
  for f in "$@"; do points "$f" "$m"; done \
    | awk '{ v[$1] += $2 } END { for (k in v) print k, v[k] }' | sort
}

all_bodies() { local i; for ((i = 1; i <= $(calls); i++)); do printf '%s\n' "$CURL_DIR/body.$i"; done; }

assert_bucket() {  # <body> <metric> <attr-key> <attr-val> <value>
  jq -e --arg m "$2" --arg k "$3" --arg av "$4" --argjson v "$5" '
    [.resourceMetrics[].scopeMetrics[].metrics[] | select(.name == $m).histogram.dataPoints[]
     | select(any(.attributes[]; .key == $k and .value.stringValue == $av))] as $pts
    | ($pts | length) == 1 and ($pts[0] | . as $p
      | ($p.bucketCounts | map(tonumber)) as $b
      | ($p.explicitBounds | map(select(. < $v)) | length) as $i
      | ($b | length) == ($p.explicitBounds | length) + 1
        and ($b | add) == 1 and $b[$i] == 1 and ($p.sum == $v))' "$1" >/dev/null \
    || fail "histogram $2 $3=$4 should hold exactly one observation of $5 in the right bucket: $(jq -c . "$1")"
}

assert_counts() {  # <label> <expected> <actual>
  assert_equals "$2" "$3" "$1"
}

test_off_means_nothing() {
  local out status
  make_case off
  OTEL_ENV=()
  ledger_append 1 22
  out=$(run_otel emit 2>&1); status=$?
  expect_code 0 "$status" "emit with no endpoint: $out"
  assert_equals 0 "$(calls)" "no endpoint must never call the sender"
  assert_equals "fleet-ledger.jsonl" "$(find "$STATE_DIR" -mindepth 1 -printf '%f\n')" "no endpoint must leave no state file"
  out=$(run_otel worker-env proj ship 2>&1); status=$?
  expect_code 0 "$status" "worker-env with no endpoint: $out"
  assert_equals "" "$out" "worker-env with no endpoint must print nothing"
  out=$(run_otel status 2>&1); status=$?
  expect_code 0 "$status" "status with no endpoint: $out"
  assert_contains "$out" "off" "status must say it is off"
  pass "off: no endpoint sends nothing, writes nothing and adds no worker environment"
}

test_environment_wins_over_dotenv() {
  local out
  make_case dotenv
  printf 'OTEL_EXPORTER_OTLP_ENDPOINT=http://from-dotenv.invalid:4318\n' > "$HOME_DIR/.env"
  ledger_append 1 4
  out=$(run_otel emit 2>&1) || fail "emit failed: $out"
  assert_grep "http://collector.invalid:4318/v1/metrics" "$CURL_DIR/argv.1" "the environment endpoint must win"
  assert_no_grep "from-dotenv" "$CURL_DIR/argv.1" "the .env endpoint must lose to the environment"
  OTEL_ENV=()
  NOW=1200100
  ledger_append 5 5
  out=$(run_otel emit 2>&1) || fail "emit from .env failed: $out"
  assert_grep "http://from-dotenv.invalid:4318/v1/metrics" "$CURL_DIR/argv.2" "with no environment value the .env endpoint must be used"
  pass "the environment wins over .env, and .env alone configures the emitter"
}

test_ledger_prerequisite() {
  local out status
  make_case noledger off
  ledger_append 1 22
  out=$(run_otel emit 2>&1); status=$?
  expect_code 0 "$status" "emit without the ledger flag: $out"
  assert_equals 0 "$(calls)" "without the fleet-ledger flag nothing may be sent"
  out=$(run_otel status 2>&1)
  assert_contains "$out" "fleet-ledger" "status must name the missing fleet-ledger flag"
  pass "endpoint without the fleet ledger sends nothing and status says why"
}

test_counters_gauge_and_durations() {
  local out body
  make_case metrics
  ledger_append 1 22
  printf '0 0 0\n' > "$STATE_DIR/.otel-state"
  out=$(run_otel emit 2>&1) || fail "emit failed: $out"
  assert_equals 1 "$(calls)" "one batch for the whole ledger"
  body="$CURL_DIR/body.1"
  assert_counts "workers.started" "kind=scout,project=projbeta 1
kind=secondmate,project=none 1
kind=ship,project=projalpha 2" "$(points "$body" quartermaster.workers.started)"
  assert_counts "workers.finished (a repeated done counts once)" "kind=scout,project=projbeta 1
kind=ship,project=projalpha 1" "$(points "$body" quartermaster.workers.finished)"
  assert_counts "workers.failed" "kind=ship,project=projalpha 1" "$(points "$body" quartermaster.workers.failed)"
  assert_counts "workers.running (whole ledger, cleaned-up task excluded)" "kind=scout,project=projbeta 1
kind=secondmate,project=none 1
kind=ship,project=projalpha 1" "$(points "$body" quartermaster.workers.running)"
  assert_counts "prs.merged" "kind=scout,project=projbeta,via=local 1
kind=ship,project=projalpha,via=pr 1" "$(points "$body" quartermaster.prs.merged)"
  assert_counts "pr.merge_wait (pr_ready to merged; the local merge has none)" "project=projalpha 1 120" \
    "$(points "$body" quartermaster.pr.merge_wait)"
  assert_counts "decision.wait (unkeyed ignored)" "decision=other,project=projalpha 1 30
decision=spec-approval,project=projalpha 1 110
decision=tests-approval,project=projbeta 1 100000
decision=validation,project=projalpha 1 600" "$(points "$body" quartermaster.decision.wait)"
  assert_bucket "$body" quartermaster.decision.wait decision other 30
  assert_bucket "$body" quartermaster.decision.wait decision spec-approval 110
  assert_bucket "$body" quartermaster.decision.wait decision validation 600
  assert_bucket "$body" quartermaster.decision.wait decision tests-approval 100000
  assert_bucket "$body" quartermaster.pr.merge_wait project projalpha 120
  assert_counts "validation.findings (three ids on the nm- keyed line)" "project=projalpha 3" \
    "$(points "$body" quartermaster.validation.findings)"
  pass "every fleet metric is derived correctly from the sample ledger"
}

test_labels_carry_no_user_content() {
  local body keys
  make_case labels
  EXTRA_ENV=("OTEL_RESOURCE_ATTRIBUTES=deployment.environment=prod,team=blue")
  ledger_append 1 22
  printf '0 0 0\n' > "$STATE_DIR/.otel-state"
  run_otel emit >/dev/null 2>&1 || fail "emit failed"
  body="$CURL_DIR/body.1"
  if grep -qi sentinel "$body"; then fail "a task id, status text, path or PR URL leaked into the payload: $(cat "$body")"; fi
  keys=$(jq -r '[.resourceMetrics[].scopeMetrics[].metrics[] | (.sum // .gauge // .histogram).dataPoints[].attributes[].key] | unique | join(",")' "$body")
  assert_equals "decision,kind,project,via" "$keys" "metric attribute keys"
  assert_equals "quartermaster" "$(jq -r '.resourceMetrics[0].resource.attributes[] | select(.key == "service.name").value.stringValue' "$body")" "service.name"
  assert_equals "qm-home-labels" "$(jq -r '.resourceMetrics[0].resource.attributes[] | select(.key == "quartermaster.home").value.stringValue' "$body")" "quartermaster.home"
  assert_equals "prod" "$(jq -r '.resourceMetrics[0].resource.attributes[] | select(.key == "deployment.environment").value.stringValue' "$body")" "the operator's resource attributes"
  EXTRA_ENV=()
  pass "labels carry only project, kind, via and decision; the resource carries the home and the operator's attributes"
}

test_incremental_batches() {
  local out i bodies
  make_case incremental
  ledger_append 1 "$FIRST_BATCH_END"
  printf '0 0 0\n' > "$STATE_DIR/.otel-state"
  out=$(run_otel emit 2>&1) || fail "first emit failed: $out"
  assert_equals 1 "$(calls)" "first batch"
  NOW=$((NOW + 1))
  out=$(run_otel emit 2>&1) || fail "idle emit failed: $out"
  assert_equals 1 "$(calls)" "no new lines and inside the refresh interval must send nothing"
  NOW=$((NOW + 100))
  out=$(run_otel emit 2>&1) || fail "refresh emit failed: $out"
  assert_equals 2 "$(calls)" "after the refresh interval the gauge is sent again"
  assert_equals "" "$(points "$CURL_DIR/body.2" quartermaster.workers.started)" "a refresh carries no counters"
  assert_counts "refresh gauge" "kind=scout,project=projbeta 1
kind=secondmate,project=none 1
kind=ship,project=projalpha 2" "$(points "$CURL_DIR/body.2" quartermaster.workers.running)"
  ledger_append $((FIRST_BATCH_END + 1)) 22
  NOW=$((NOW + 1))
  out=$(run_otel emit 2>&1) || fail "second emit failed: $out"
  assert_equals 3 "$(calls)" "second batch"
  bodies=()
  for i in 1 3; do bodies+=("$CURL_DIR/body.$i"); done
  assert_counts "started across batches" "kind=scout,project=projbeta 1
kind=secondmate,project=none 1
kind=ship,project=projalpha 2" "$(total quartermaster.workers.started "${bodies[@]}")"
  assert_counts "finished across batches" "kind=scout,project=projbeta 1
kind=ship,project=projalpha 1" "$(total quartermaster.workers.finished "${bodies[@]}")"
  assert_equals "" "$(points "$CURL_DIR/body.3" quartermaster.workers.started)" "the second batch carries only new events"
  assert_counts "decision waits pair across the batch split" "decision=other,project=projalpha 1 30
decision=spec-approval,project=projalpha 1 110
decision=tests-approval,project=projbeta 1 100000
decision=validation,project=projalpha 1 600" "$(for i in 1 3; do points "$CURL_DIR/body.$i" quartermaster.decision.wait; done | sort)"
  assert_counts "final gauge" "kind=scout,project=projbeta 1
kind=secondmate,project=none 1
kind=ship,project=projalpha 1" "$(points "$CURL_DIR/body.3" quartermaster.workers.running)"
  : > "$STATE_DIR/fleet-ledger.jsonl"
  ledger_append 1 4
  NOW=$((NOW + 1))
  run_otel emit >/dev/null 2>&1 || fail "emit after truncation failed"
  assert_counts "a truncated ledger restarts from its beginning" "kind=scout,project=projbeta 1
kind=secondmate,project=none 1
kind=ship,project=projalpha 2" "$(points "$CURL_DIR/body.4" quartermaster.workers.started)"
  pass "emit sends only new events, pairs across batches, refreshes the gauge on an interval, and survives truncation"
}

test_credentials_stay_out_of_everything() {
  local out all
  make_case creds
  EXTRA_ENV=("OTEL_EXPORTER_OTLP_HEADERS=api-key=SECRETVALUE123,x-team=blue")
  ledger_append 1 22
  printf '0 0 0\n' > "$STATE_DIR/.otel-state"
  out=$(run_otel emit 2>&1) || fail "emit failed: $out"
  assert_not_contains "$out" SECRETVALUE123 "emit output"
  out=$(run_otel status 2>&1) || fail "status failed: $out"
  assert_not_contains "$out" SECRETVALUE123 "status output"
  assert_no_grep SECRETVALUE123 "$CURL_DIR/argv.1" "the headers must not be on the command line"
  assert_grep "api-key: SECRETVALUE123" "$CURL_DIR/stdin.1" "the headers must reach curl on its stdin config"
  assert_grep "x-team: blue" "$CURL_DIR/stdin.1" "every configured header must be sent"
  assert_no_grep SECRETVALUE123 "$CURL_DIR/body.1" "the headers must not be in the payload"
  all=$(grep -rl SECRETVALUE123 "$STATE_DIR" "$HOME_DIR/config" 2>/dev/null || true)
  assert_equals "" "$all" "no state or config file may hold the headers"
  out=$(run_otel worker-env proj ship 2>&1 >/dev/null) || fail "worker-env failed: $out"
  assert_not_contains "$out" SECRETVALUE123 "worker-env stderr (its stdout is the export lines the spawn captures)"
  EXTRA_ENV=()
  pass "headers reach curl only on stdin and appear in no output, argument list, payload or state file"
}

test_sender_failure_is_harmless() {
  local variant out status want last maxt
  for variant in exit7 slow nocurl; do
    make_case "fail-$variant"
    ledger_append 1 22
  printf '0 0 0\n' > "$STATE_DIR/.otel-state"
    EXTRA_ENV=()
    OTEL_PATH=
    case "$variant" in
      exit7) EXTRA_ENV=(FM_FAKE_CURL_EXIT=7) ;;
      slow) EXTRA_ENV=(FM_FAKE_CURL_SLEEP=600) ;;
      nocurl) OTEL_PATH=$(fm_test_base_path_sans "$BASE_PATH" curl) ;;
    esac
    out=$(run_otel emit 2>&1); status=$?
    expect_code 0 "$status" "$variant: a failing sender must not fail emit: $out"
    if [ "$variant" != nocurl ]; then
      assert_equals 1 "$(calls)" "$variant: one attempt"
      maxt=$(sed -n '/^--max-time$/{n;p;}' "$CURL_DIR/argv.1")
      case "$maxt" in ''|*[!0-9]*) fail "$variant: the sender must carry a numeric --max-time, got '$maxt'" ;; esac
      [ "$maxt" -le 10 ] || fail "$variant: --max-time $maxt is too long for a poll-side hook"
    fi
    NOW=$((NOW + 10))
    OTEL_PATH=
    EXTRA_ENV=(FM_FAKE_CURL_EXIT=7)
    out=$(run_otel emit 2>&1); status=$?
    expect_code 0 "$status" "$variant: emit inside the pause: $out"
    if [ "$variant" = nocurl ]; then want=0; else want=1; fi
    assert_equals "$want" "$(calls)" "$variant: no new attempt inside the retry pause"
    EXTRA_ENV=()
    NOW=$((NOW + 100))
    out=$(run_otel emit 2>&1); status=$?
    expect_code 0 "$status" "$variant: the retry: $out"
    last="$CURL_DIR/body.$(calls)"
    [ -f "$last" ] || fail "$variant: the retry must reach the sender"
    assert_counts "$variant: the retry carries the whole undelivered batch" "kind=scout,project=projbeta 1
kind=secondmate,project=none 1
kind=ship,project=projalpha 2" "$(points "$last" quartermaster.workers.started)"
  done
  OTEL_PATH=
  pass "a failing, slow or missing sender never fails emit, pauses retries, and loses nothing"
}

test_grpc_is_declined_but_passed_to_workers() {
  local out seen
  make_case grpc
  EXTRA_ENV=(OTEL_EXPORTER_OTLP_PROTOCOL=grpc)
  ledger_append 1 22
  printf '0 0 0\n' > "$STATE_DIR/.otel-state"
  out=$(run_otel emit 2>&1) || fail "emit failed: $out"
  assert_equals 0 "$(calls)" "the emitter cannot speak gRPC and must send nothing"
  out=$(run_otel status 2>&1)
  assert_contains "$out" grpc "status must say why nothing is sent"
  out=$(run_otel worker-env proj ship) || fail "worker-env failed"
  # shellcheck disable=SC2016 # the variables expand in the child shell
  seen=$(env -i PATH="$BASE_PATH" bash -c 'eval "$1"; printf "%s" "$OTEL_EXPORTER_OTLP_PROTOCOL"' _ "$out")
  assert_equals grpc "$seen" "workers still get the operator's protocol"
  EXTRA_ENV=()
  pass "gRPC: the emitter declines with a reason while workers keep the setting"
}

test_worker_environment() {
  local out seen
  make_case workerenv
  EXTRA_ENV=(OTEL_EXPORTER_OTLP_HEADERS=api-key=abc "OTEL_RESOURCE_ATTRIBUTES=deployment.environment=prod")
  out=$(run_otel worker-env myproj scout) || fail "worker-env failed"
  # shellcheck disable=SC2016 # the variables expand in the child shell
  seen=$(env -i PATH="$BASE_PATH" bash -c 'eval "$1"; env | grep -E "^(CLAUDE_CODE_ENABLE_TELEMETRY|OTEL_)" | sort' _ "$out")
  assert_equals "CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_EXPORTER_OTLP_ENDPOINT=http://collector.invalid:4318
OTEL_EXPORTER_OTLP_HEADERS=api-key=abc
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_METRICS_EXPORTER=otlp
OTEL_RESOURCE_ATTRIBUTES=deployment.environment=prod,quartermaster.home=qm-home-workerenv,quartermaster.project=myproj,quartermaster.task_kind=scout" "$seen" "the worker environment"
  EXTRA_ENV=()
  pass "worker-env: telemetry on, endpoint, headers, a default protocol, and resource attributes naming home, project and kind; no content logging"
}

test_watcher_hook_never_blocks_a_poll() {
  local start elapsed out i
  make_case watcher
  printf '0 0 0\n' > "$STATE_DIR/.otel-state"
  printf '%s\n' "$$" > "$STATE_DIR/.lock"
  touch "$STATE_DIR/.last-watcher-beat"
  printf 'working [at=1790000000]: hello\n' > "$STATE_DIR/sentinel-w1.status"
  EXTRA_ENV=(FM_FAKE_CURL_HANG=6 FM_POLL=1 FM_SIGNAL_GRACE=1 FM_CHECK_INTERVAL=999999)
  start=$(date +%s)
  out=$(in_home "$ROOT/bin/fm-watch-checkpoint.sh" --seconds 2 2>&1) || true
  elapsed=$(( $(date +%s) - start ))
  EXTRA_ENV=()
  case "$out" in *"checkpoint:"*|*"signal:"*) ;; *) fail "watcher checkpoint did not run: $out" ;; esac
  [ "$elapsed" -lt 6 ] || fail "a hanging sender held the watcher poll for ${elapsed}s"
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    [ -e "$CURL_DIR/argv.1" ] && break
    sleep 0.25
  done
  assert_present "$CURL_DIR/argv.1" "the watcher poll never invoked the emitter"
  pass "the watcher invokes the emitter detached: a hanging sender does not hold the poll"
}

test_first_enablement_counts_only_going_forward() {
  local out first second
  make_case firstrun
  ledger_append 1 12
  out=$(run_otel emit 2>&1) || fail "first emit failed: $out"
  first="$CURL_DIR/body.1"
  for m in workers.started workers.finished workers.failed prs.merged pr.merge_wait decision.wait; do
    assert_counts "first enablement must not count history: $m" "" "$(points "$first" "quartermaster.$m")"
  done
  ledger_append 13 22
  NOW=$((NOW + 1))
  out=$(run_otel emit 2>&1) || fail "second emit failed: $out"
  second="$CURL_DIR/body.2"
  assert_counts "workers.started (second)" "" "$(points "$second" quartermaster.workers.started)"
  assert_counts "workers.finished (second)" "kind=scout,project=projbeta 1
kind=ship,project=projalpha 1" "$(points "$second" quartermaster.workers.finished)"
  assert_counts "prs.merged (second)" "kind=scout,project=projbeta,via=local 1
kind=ship,project=projalpha,via=pr 1" "$(points "$second" quartermaster.prs.merged)"
  pass "first enablement counts only going forward"
}

fm_test_run \
  test_off_means_nothing \
  test_environment_wins_over_dotenv \
  test_ledger_prerequisite \
  test_counters_gauge_and_durations \
  test_labels_carry_no_user_content \
  test_incremental_batches \
  test_credentials_stay_out_of_everything \
  test_sender_failure_is_harmless \
  test_grpc_is_declined_but_passed_to_workers \
  test_worker_environment \
  test_first_enablement_counts_only_going_forward \
  test_watcher_hook_never_blocks_a_poll
