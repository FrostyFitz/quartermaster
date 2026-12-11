#!/usr/bin/env bash
# tests/fm-wake-settle.test.sh - bin/fm-wake-settle.sh settles only the wake rows
# main has nothing left to do for, and leaves every other row queued and
# untouched: a captain inbox note, a ready PR, a decision, a failure, a
# signal, a stale or heartbeat row, and any mix that holds one of those.
# It also covers the host's batching and cleanup modes: --hold-check names a
# queue of only non-urgent rows, and --cleanup tears a merged task down first.
set -u

# shellcheck source=tests/wake-helpers.sh
. "$(dirname "${BASH_SOURCE[0]}")/wake-helpers.sh"

SETTLE="$ROOT/bin/fm-wake-settle.sh"
TMP_ROOT=$(fm_test_tmproot fm-wake-settle)

settle() { FM_STATE_OVERRIDE="$1/state" "$SETTLE" "${@:2}"; }
queued() { awk 'END { print NR + 0 }' "$1/state/.wake-queue" 2>/dev/null; }

# A presented inactive-outcome receipt, as bin/fm-inactive-reconcile.sh writes it.
presented_receipt() {  # <case-dir> <fingerprint> <task> <state> <pr>
  mkdir -p "$1/state/terminal-outcomes"
  printf 'schema=fm-terminal-outcome.v1\nfingerprint=%s\ntask_id=%s\nstate=%s\npr=%s\nphase=presentation\n' \
    "$2" "$3" "$4" "$5" > "$1/state/terminal-outcomes/$2.presented"
}

test_settles_a_bare_rearm_resurface_but_never_an_empty_queue() {
  local dir
  dir=$(make_case bare)
  settle "$dir" --check && fail "an empty queue still owes main its recovery presentation"
  append_wake "$dir/state" check rearm-resurface 'check: rearm-resurface'
  settle "$dir" >/dev/null || fail "a lone rearm-resurface row must settle"
  [ "$(queued "$dir")" -eq 0 ] || fail "the settled rearm-resurface row stayed queued"
  pass "settle: a lone rearm-resurface row settles and an empty queue does not"
}

test_settles_a_merge_landed_row_only_for_a_torn_down_task() {
  local dir url
  dir=$(make_case merge)
  url=https://github.com/o/r/pull/9
  printf 'project=demo\n' > "$dir/state/live.meta"
  append_wake "$dir/state" check "merged-live-$url" "check: merge landed: live $url"
  settle "$dir" --check && fail "a merge for a task whose record still exists is main's to tear down"
  [ "$(queued "$dir")" -eq 1 ] || fail "a refused settle must leave the row queued"
  rm -f "$dir/state/live.meta"
  settle "$dir" >/dev/null || fail "a merge for a torn-down task must settle"
  [ "$(queued "$dir")" -eq 0 ] || fail "the settled merge row stayed queued"
  pass "settle: a merge-landed row settles only after its task was torn down"
}

test_settles_an_inactive_outcome_only_for_an_already_presented_pr() {
  local dir pr
  dir=$(make_case inactive)
  pr=https://github.com/o/r/pull/7
  append_wake "$dir/state" check inactive-outcome:aaaa \
    "inactive terminal outcome awaiting captain presentation: child=t1 state=done pr=$pr"
  settle "$dir" --check && fail "an outcome never presented must reach main"
  presented_receipt "$dir" bbbb t1 "done" "https://github.com/o/r/pull/8"
  settle "$dir" --check && fail "a presented receipt for a different PR must not settle it"
  presented_receipt "$dir" cccc t1 "done" "$pr"
  settle "$dir" >/dev/null || fail "a repeat for an already presented PR must settle"
  [ "$(queued "$dir")" -eq 0 ] || fail "the settled inactive-outcome row stayed queued"
  pass "settle: an inactive-outcome repeat settles only for an already presented PR"
}

test_never_settles_what_the_captain_must_hear() {
  local dir kind
  dir=$(make_case captain)
  # Each needing row, alone and beside rows that would settle.
  for kind in "check inbox:note1 check:inbox-note" "signal t1.status signal:ready" "stale fm-t1 stale:t1" "heartbeat hb heartbeat:"; do
    # shellcheck disable=SC2086 # kind, key, payload
    set -- $kind
    append_wake "$dir/state" check rearm-resurface 'check: rearm-resurface'
    append_wake "$dir/state" "$1" "$2" "$3"
    settle "$dir" --check && fail "a $1 row $2 must keep the whole queue for main"
    settle "$dir" >/dev/null && fail "a $1 row $2 must not be acknowledged"
    [ "$(queued "$dir")" -eq 2 ] || fail "a refused settle consumed rows beside the $1 row"
    : > "$dir/state/.wake-queue"
  done
  pass "settle: an inbox note, signal, stale, or heartbeat row keeps its queue for main untouched"
}

test_settle_acknowledges_through_the_drain_and_retires_the_marker() {
  local dir url
  dir=$(make_case marker)
  url=https://github.com/o/r/pull/3
  append_wake "$dir/state" check rearm-resurface 'check: rearm-resurface'
  append_wake "$dir/state" check "merged-gone-$url" "check: merge landed: gone $url"
  settle "$dir" >/dev/null || fail "settled rows must acknowledge"
  [ ! -s "$dir/state/.wake-queue" ] || fail "the queue kept settled rows"
  case "$(cat "$dir/state/.watcher-down" 2>/dev/null)" in pending:*|announced:*) fail "the recovery episode stayed open after the queue emptied" ;; esac
  [ ! -s "$dir/state/.main-eligible-rows" ] || fail "main's claim kept settled rows"
  FM_STATE_OVERRIDE="$dir/state" "$ROOT/bin/fm-wake-drain.sh" 2>&1 | grep -q 'WAKE_ACK_REQUIRED' \
    && fail "a drain after settling still asked main to acknowledge"
  pass "settle: acknowledgement goes through the drain and retires the recovery episode"
}


# A deck note as bin/fm-inbox.sh stores it, announced with its wake row.
deck_note() {  # <case-dir> <id> <task> <option label> <recorded answer>
  mkdir -p "$1/state/inbox"
  printf 'id=%s\nat=2026-12-10T00:00:00Z\nsource=text\nannounce_marker=1\nrequest_id=decision-%s\n--\n' "$2" "$3" > "$1/state/inbox/$2.note"
  printf 'The owner answered the decision held on backlog item %s from the deck'"'"'s Waiting on you page, and the answer is recorded; act on it (start the work it unblocks).\nOption or reply: %s\nRecorded answer: %s\n' \
    "$3" "$4" "$5" >> "$1/state/inbox/$2.note"
  append_wake "$1/state" check "inbox:$2" "check: captain inbox note $2 - The owner answered the decision held on backlog item $3"
}

# A teardown stand-in: logs its arguments, then succeeds (removes the task's
# record), refuses (exit 1 with a reason), or hangs, as FAKE_TEARDOWN says.
fake_teardown() {  # <case-dir>; prints the stand-in's path
  local dir=$1
  cat > "$dir/teardown" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$FAKE_TEARDOWN_LOG"
case "${FAKE_TEARDOWN:-ok}" in
  ok) rm -f "$FM_STATE_OVERRIDE/$1.meta" ;;
  refuse) echo "refusing: $1 has unlanded work"; echo "second line"; exit 1 ;;
  hang) sleep 30 ;;
esac
SH
  chmod +x "$dir/teardown"
  : > "$dir/teardown.log"
  printf '%s\n' "$dir/teardown"
}
settle_cleanup() {  # <case-dir> <mode> [args...]
  local dir=$1 mode=$2
  shift 2
  FAKE_TEARDOWN=$mode FAKE_TEARDOWN_LOG="$dir/teardown.log" FM_WAKE_SETTLE_TEARDOWN="$dir/teardown" \
    FM_STATE_OVERRIDE="$dir/state" "$SETTLE" "$@"
}

test_hold_check_holds_only_a_queue_of_non_urgent_rows() {
  local dir
  dir=$(make_case hold-ok)
  settle "$dir" --hold-check && fail "an empty queue still owes main its recovery presentation"
  printf 'done [at=1]: PR https://github.com/o/r/pull/1\n' > "$dir/state/t1.status"
  printf 'working [at=1]: step\n' > "$dir/state/t2.status"
  append_wake "$dir/state" check inbox:n1 'check: captain inbox note n1 - hello'
  append_wake "$dir/state" check merged-t3-u 'check: merge landed: t3 https://github.com/o/r/pull/3'
  append_wake "$dir/state" check rearm-resurface 'check: rearm-resurface'
  append_wake "$dir/state" check inactive-outcome:aa 'inactive terminal outcome awaiting captain presentation: child=t4 state=done pr=https://github.com/o/r/pull/4'
  append_wake "$dir/state" stale fm-t1 'stale: fm-t1'
  append_wake "$dir/state" signal t1.status 'signal:t1.status'
  append_wake "$dir/state" signal t2.status 'signal:t2.status'
  settle "$dir" --hold-check || fail "a queue of only non-urgent rows must be holdable"
  [ "$(queued "$dir")" -eq 7 ] || fail "classifying a hold consumed rows"
  pass "settle: --hold-check names a queue of only non-urgent rows and consumes nothing"
}

test_hold_check_never_holds_an_urgent_row() {
  local dir row status
  dir=$(make_case hold-urgent)
  append_wake "$dir/state" check inbox:n1 'check: captain inbox note n1 - hello'
  settle "$dir" --hold-check || fail "control: a lone inbox note must be holdable"
  : > "$dir/state/.wake-queue"
  for status in needs-decision blocked failed; do
    printf '%s [at=1]: x\n' "$status" > "$dir/state/u1.status"
    append_wake "$dir/state" check inbox:n1 'check: captain inbox note n1 - hello'
    append_wake "$dir/state" signal u1.status 'signal:u1.status'
    settle "$dir" --hold-check && fail "a $status signal beside a note must not be held"
    : > "$dir/state/.wake-queue"
  done
  append_wake "$dir/state" signal u1.status 'needs-decision:u1.status'
  printf 'done [at=1]: x\n' > "$dir/state/u1.status"
  settle "$dir" --hold-check && fail "a payload marked needs-decision must not be held"
  : > "$dir/state/.wake-queue"
  append_wake "$dir/state" signal gone.status 'signal:gone.status'
  settle "$dir" --hold-check && fail "a signal whose status file is unreadable must not be held"
  : > "$dir/state/.wake-queue"
  for row in "heartbeat hb heartbeat:" "check secondmate-stall:x check: secondmate x stalled" "check gate:x check: ask-user gate parked x" "check decision-overdue:x check: open decision overdue x" "check contributions check: contributions"; do
    # shellcheck disable=SC2086 # kind, key, payload
    set -- $row
    append_wake "$dir/state" check inbox:n1 'check: captain inbox note n1 - hello'
    append_wake "$dir/state" "$1" "$2" "$*"
    settle "$dir" --hold-check && fail "a $1 row $2 must reach main at once"
    [ "$(queued "$dir")" -eq 2 ] || fail "a refused hold consumed rows"
    : > "$dir/state/.wake-queue"
  done
  pass "settle: --hold-check never holds a needs-decision, blocked, failed, unreadable, heartbeat, other-check, or unknown row"
}

test_cleanup_settles_a_merge_row_once_teardown_succeeds() {
  local dir url
  dir=$(make_case cleanup-ok)
  url=https://github.com/o/r/pull/5
  fake_teardown "$dir" >/dev/null
  printf 'project=demo\n' > "$dir/state/live.meta"
  append_wake "$dir/state" check "merged-live-$url" "check: merge landed: live $url"
  settle_cleanup "$dir" ok --cleanup --check || fail "a merge row for a live task must be cleanable"
  [ ! -s "$dir/teardown.log" ] || fail "--check must run no teardown"
  [ -e "$dir/state/live.meta" ] || fail "--check tore a task down"
  settle_cleanup "$dir" ok --cleanup >/dev/null || fail "a merge row whose teardown succeeds must settle"
  [ "$(cat "$dir/teardown.log")" = live ] || fail "teardown must run once for the task, with no flags: $(cat "$dir/teardown.log")"
  [ "$(queued "$dir")" -eq 0 ] || fail "the cleaned-up merge row stayed queued"
  pass "settle: --cleanup tears a merged task down and settles its row, and --check tears nothing down"
}

test_cleanup_refusal_keeps_the_row_and_never_forces() {
  local dir url out rc=0
  dir=$(make_case cleanup-refuse)
  url=https://github.com/o/r/pull/6
  fake_teardown "$dir" >/dev/null
  printf 'project=demo\n' > "$dir/state/live.meta"
  append_wake "$dir/state" check "merged-live-$url" "check: merge landed: live $url"
  out=$(settle_cleanup "$dir" refuse --cleanup) || rc=$?
  expect_code 1 "$rc" "a refused teardown"
  [ "$(cat "$dir/teardown.log")" = live ] || fail "teardown was never asked: $(cat "$dir/teardown.log")"
  case "$out" in *'cleanup-refused live'*'unlanded work'*) ;; *) fail "the refusal's reason must be printed: $out" ;; esac
  [ "$(queued "$dir")" -eq 1 ] || fail "a refused cleanup consumed the row"
  [ -e "$dir/state/live.meta" ] || fail "a refused cleanup removed the task record"
  assert_no_grep --force "$dir/teardown.log" "cleanup must never force a teardown"
  pass "settle: a refused teardown leaves the row queued, prints why, and is never forced"
}

test_cleanup_is_bounded() {
  local dir url rc=0
  dir=$(make_case cleanup-hang)
  url=https://github.com/o/r/pull/7
  fake_teardown "$dir" >/dev/null
  printf 'project=demo\n' > "$dir/state/live.meta"
  append_wake "$dir/state" check "merged-live-$url" "check: merge landed: live $url"
  FM_SUPERVISION_HOST_CLEANUP_TIMEOUT=1 settle_cleanup "$dir" hang --cleanup >/dev/null 2>&1 || rc=$?
  expect_code 1 "$rc" "a hung teardown"
  [ -s "$dir/teardown.log" ] || fail "teardown was never asked"
  [ "$(queued "$dir")" -eq 1 ] || fail "a hung cleanup consumed the row"
  pass "settle: a teardown that outlives the cleanup timeout leaves the row queued"
}

test_a_dropped_deck_answer_settles_only_with_no_live_worker() {
  local dir
  dir=$(make_case drop)
  deck_note "$dir" n1 gone-task Dropped 'Drop this; no longer needed.'
  settle "$dir" >/dev/null || fail "a dropped answer with no live worker must settle"
  [ "$(queued "$dir")" -eq 0 ] || fail "the settled note's row stayed queued"
  [ -f "$dir/state/inbox/handled/n1.note" ] && [ ! -f "$dir/state/inbox/n1.note" ] || fail "the settled note was not acknowledged"
  printf 'project=demo\n' > "$dir/state/proj-x.meta"
  deck_note "$dir" n2 proj-x-spec-approval Dropped 'Drop this; no longer needed.'
  settle "$dir" --check && fail "a drop whose worker is live under a dash prefix must reach main"
  deck_note "$dir" n3 proj-x Dropped 'Drop this; no longer needed.'
  : > "$dir/state/.wake-queue"
  append_wake "$dir/state" check inbox:n3 'check: captain inbox note n3 - x'
  settle "$dir" --check && fail "a drop whose task is itself live must reach main"
  [ -f "$dir/state/inbox/n3.note" ] || fail "a refused settle moved the note"
  pass "settle: a Dropped deck answer settles and is acknowledged only when no worker record is live"
}

test_no_other_deck_answer_shape_settles() {
  local dir n=0 label answer row suffix
  dir=$(make_case notes)
  deck_note "$dir" c0 gone-task Dropped 'Drop this; no longer needed.'
  settle "$dir" --check || fail "control: a dropped answer with no live worker must settle"
  : > "$dir/state/.wake-queue"
  for row in 'Replied|Build it now' 'Chose "Build it"|Build it' 'Approve spec|Spec approved. Start the implementation.'; do
    label=${row%%|*}
    answer=${row#*|}
    n=$((n + 1))
    deck_note "$dir" "n$n" gone-task "$label" "$answer"
    settle "$dir" --check && fail "an answer '$label' must reach main"
    : > "$dir/state/.wake-queue"
  done
  for suffix in spec-approval tests-approval test-change; do
    n=$((n + 1))
    deck_note "$dir" "n$n" "gone-task-$suffix" Dropped 'Drop this; no longer needed.'
    printf 'project=demo\n' > "$dir/state/gone-task.meta"
    settle "$dir" --check && fail "a $suffix drop for a live worker must reach main"
    rm -f "$dir/state/gone-task.meta"
    : > "$dir/state/.wake-queue"
  done
  mkdir -p "$dir/state/inbox"
  printf 'id=u1\n--\nSpec feedback for task gone-task: tighten it\n' > "$dir/state/inbox/u1.note"
  append_wake "$dir/state" check inbox:u1 'check: captain inbox note u1 - Spec feedback'
  settle "$dir" --check && fail "spec feedback must reach main"
  : > "$dir/state/.wake-queue"
  append_wake "$dir/state" check inbox:missing 'check: captain inbox note missing - x'
  settle "$dir" --check && fail "a note that cannot be read must reach main"
  : > "$dir/state/.wake-queue"
  printf 'id=g\n--\n' > "$dir/state/inbox/g.note"
  append_wake "$dir/state" check inbox:g 'check: captain inbox note g - x'
  settle "$dir" --check && fail "a note with an empty body must reach main"
  pass "settle: no deck note other than a dropped answer settles"
}

# Main may present rows (leaving a presented-rows record) before the host's
# settler closes the same rows. The settler's acknowledgement must retire that
# record too, or the guard keeps telling main a presented row awaits
# acknowledgement for a row that no longer exists.
test_settling_rows_main_already_presented_retires_the_presented_record() {
  local dir state
  dir=$(make_case presented-then-settled)
  state="$dir/state"
  printf 'window=test:fm-x\nkind=ship\n' > "$state/x.meta"
  append_wake "$state" check rearm-resurface 'check: rearm-resurface'
  FM_STATE_OVERRIDE="$state" "$ROOT/bin/fm-wake-drain.sh" >/dev/null 2>&1 || fail "drain failed"
  [ -s "$state/.main-presented-rows" ] || fail "the drain recorded no presented rows, so this case proves nothing"
  FM_STATE_OVERRIDE="$state" "$ROOT/bin/fm-guard.sh" 2>"$dir/before.err" >/dev/null || true
  grep -Fq 'presented wake row(s) await acknowledgement' "$dir/before.err" \
    || fail "guard did not report the presented row before the settle, so the after check is vacuous"
  settle "$dir" >/dev/null || fail "the presented row must settle"
  [ "$(queued "$dir")" -eq 0 ] || fail "the settled row stayed queued"
  [ ! -s "$state/.main-presented-rows" ] || fail "the settled row's presented record survived the acknowledgement"
  FM_STATE_OVERRIDE="$state" "$ROOT/bin/fm-guard.sh" 2>"$dir/after.err" >/dev/null || true
  ! grep -Fq 'await acknowledgement' "$dir/after.err" || fail "guard still reports rows awaiting acknowledgement after the settle"
  pass "settle: acknowledging rows main already presented retires their presented record"
}

# With no presented record at all (the host settled the row before main ever saw
# it) the settle still acknowledges and exits clean.
test_settling_rows_main_never_presented_needs_no_presented_record() {
  local dir state
  dir=$(make_case never-presented)
  state="$dir/state"
  append_wake "$state" check rearm-resurface 'check: rearm-resurface'
  [ ! -e "$state/.main-presented-rows" ] || fail "fixture already had a presented record"
  settle "$dir" >"$dir/settle.out" 2>&1 || fail "settle failed without a presented record: $(cat "$dir/settle.out")"
  grep -q '^settled 1 row' "$dir/settle.out" || fail "settle did not report the row: $(cat "$dir/settle.out")"
  [ "$(queued "$dir")" -eq 0 ] || fail "the row stayed queued"
  pass "settle: rows main never presented settle without a presented record"
}

test_settles_a_bare_rearm_resurface_but_never_an_empty_queue
test_settles_a_merge_landed_row_only_for_a_torn_down_task
test_settles_an_inactive_outcome_only_for_an_already_presented_pr
test_never_settles_what_the_captain_must_hear
test_settle_acknowledges_through_the_drain_and_retires_the_marker
test_hold_check_holds_only_a_queue_of_non_urgent_rows
test_hold_check_never_holds_an_urgent_row
test_cleanup_settles_a_merge_row_once_teardown_succeeds
test_cleanup_refusal_keeps_the_row_and_never_forces
test_cleanup_is_bounded
test_a_dropped_deck_answer_settles_only_with_no_live_worker
test_no_other_deck_answer_shape_settles
test_settling_rows_main_already_presented_retires_the_presented_record
test_settling_rows_main_never_presented_needs_no_presented_record
