#!/usr/bin/env bash
# tests/fm-wake-settle.test.sh - bin/fm-wake-settle.sh settles only the wake rows
# main has nothing left to do for, and leaves every other row queued and
# untouched: a captain inbox note, a ready PR, a decision, a failure, a
# signal, a stale or heartbeat row, and any mix that holds one of those.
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

test_settles_a_bare_rearm_resurface_and_an_empty_queue() {
  local dir
  dir=$(make_case bare)
  settle "$dir" --check || fail "an empty queue must settle"
  settle "$dir" >/dev/null || fail "an empty queue must settle without acknowledging anything"
  append_wake "$dir/state" check rearm-resurface 'check: rearm-resurface'
  settle "$dir" >/dev/null || fail "a lone rearm-resurface row must settle"
  [ "$(queued "$dir")" -eq 0 ] || fail "the settled rearm-resurface row stayed queued"
  pass "settle: a bare rearm-resurface and an empty queue settle"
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
  presented_receipt "$dir" bbbb t1 done "https://github.com/o/r/pull/8"
  settle "$dir" --check && fail "a presented receipt for a different PR must not settle it"
  presented_receipt "$dir" cccc t1 done "$pr"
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

test_settles_a_bare_rearm_resurface_and_an_empty_queue
test_settles_a_merge_landed_row_only_for_a_torn_down_task
test_settles_an_inactive_outcome_only_for_an_already_presented_pr
test_never_settles_what_the_captain_must_hear
test_settle_acknowledges_through_the_drain_and_retires_the_marker
