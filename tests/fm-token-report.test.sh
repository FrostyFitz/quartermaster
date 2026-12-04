#!/usr/bin/env bash
# Behavioral coverage for the read-only token report: session-kind table, main-session
# trigger table, worker hot-loop list, --since, and that no transcript text is printed.
set -u

# shellcheck source=tests/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TMP_ROOT=$(fm_test_tmproot fm-token-report)
REPORT="$ROOT/bin/fm-token-report.sh"
HOME_DIR="$TMP_ROOT/qm-home"
PROJECTS="$TMP_ROOT/projects"
SECRET='SECRETSENTINEL'
mkdir -p "$HOME_DIR"
HOME_DIR=$(cd -P "$HOME_DIR" && pwd -P)
MAIN="$PROJECTS/$(printf '%s' "$HOME_DIR" | sed 's/[^A-Za-z0-9]/-/g')"
WORKER="$PROJECTS/-h--treehouse-demo-proj-abc123-1-demo-proj"
NMA="$PROJECTS/-h--no-mistakes-worktrees-run1"
mkdir -p "$MAIN" "$WORKER" "$NMA"

user() { # <file> <ts> <text>
  printf '{"type":"user","isSidechain":false,"timestamp":"%s","message":{"role":"user","content":"%s"}}\n' "$2" "$3" >> "$1"
}
req() { # <file> <ts> <entrypoint> <rid> <cache_read> <output> [tool-json]
  printf '{"type":"assistant","requestId":"%s","entrypoint":"%s","timestamp":"%s","message":{"usage":{"input_tokens":0,"cache_read_input_tokens":%s,"output_tokens":%s,"cache_creation":{"ephemeral_1h_input_tokens":0,"ephemeral_5m_input_tokens":0}},"content":[%s]}}\n' \
    "$4" "$3" "$2" "$5" "$6" "${7:-{\"type\":\"text\",\"text\":\"$SECRET\"\}}" >> "$1"
}

# Main session: a wake turn (one request, written twice as a streamed duplicate) then a captain turn.
M="$MAIN/aaaaaaaa-0000.jsonl"
user "$M" 2026-11-01T00:00:00Z "<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\nneeds a handling turn now.\nsupervision-host: branch-outcome: $SECRET"
req "$M" 2026-11-01T00:00:01Z cli r1 1000000 0
req "$M" 2026-11-01T00:00:01Z cli r1 1000000 0
user "$M" 2026-12-01T00:00:00Z "hello $SECRET"
req "$M" 2026-12-01T00:00:01Z cli r2 0 100000
req "$MAIN/bbbbbbbb-0000.jsonl" 2026-12-01T00:00:02Z sdk-cli h1 0 10000
req "$NMA/cccccccc-0000.jsonl" 2026-12-01T00:00:03Z cli n1 0 10000

# Worker: 120 requests one second apart, each a no-mistakes poll, plus a quiet short session.
for i in $(seq 1 120); do
  s=$(printf '%02d' $((i % 60))) m=$(printf '%02d' $((i / 60)))
  req "$WORKER/dddddddd-0000.jsonl" "2026-12-01T00:$m:${s}Z" cli "w$i" 0 0 '{"type":"tool_use","name":"Bash","input":{"command":"no-mistakes axi run"}}'
done
for i in 1 2 3; do
  req "$WORKER/eeeeeeee-0000.jsonl" "2026-12-01T01:00:0${i}Z" cli "q$i" 0 0 '{"type":"tool_use","name":"Read","input":{}}'
done

run() { "$REPORT" --home "$HOME_DIR" --projects-root "$PROJECTS" "$@"; }

test_kinds_triggers_and_hot_loops() {
  local out
  out=$(run) || fail "report exited non-zero"
  assert_contains "$out" "main session" "main session kind missing"
  assert_contains "$out" "supervision host" "supervision host kind missing"
  assert_contains "$out" "workers: demo-proj" "worker kind not grouped by project"
  assert_contains "$out" "no-mistakes agents" "pipeline agent kind missing"
  # r1 deduplicated: one wake request ($0.10); r2 output $1.00 on the captain turn.
  printf '%s\n' "$out" | grep -Eq '^wake: supervision-host branch-outcome +1 +1 +0\.10 ' || fail "wake turn not counted once and costed"$'\n'"$out"
  printf '%s\n' "$out" | grep -Eq '^captain message or other +1 +1 +1\.00 ' || fail "captain turn not costed"$'\n'"$out"
  printf '%s\n' "$out" | grep -Eq '^dddddddd +120 +119 ' || fail "hot-loop worker not listed"$'\n'"$out"
  assert_not_contains "$out" "eeeeeeee" "a quiet worker was listed as a hot loop"
  assert_not_contains "$out" "$SECRET" "transcript text leaked into the report"
  pass "report tables count kinds, wake and captain turns, and hot loops without transcript text"
}

test_since_filters_old_requests() {
  local out
  out=$(run --since 2026-11-15) || fail "report with --since exited non-zero"
  assert_not_contains "$out" "supervision-host branch-outcome" "--since kept an old wake turn"
  assert_contains "$out" "since: 2026-11-15" "--since not echoed"
  pass "--since drops older requests"
}

test_bad_input_is_refused() {
  local rc
  run --since yesterday > /dev/null 2>&1
  rc=$?
  assert_not_equals 0 "$rc" "a malformed --since was accepted"
  "$REPORT" --projects-root "$TMP_ROOT/nope" > /dev/null 2>&1
  rc=$?
  assert_not_equals 0 "$rc" "a missing projects root was accepted"
  pass "malformed --since and missing projects root are refused"
}

test_kinds_triggers_and_hot_loops
test_since_filters_old_requests
test_bad_input_is_refused
